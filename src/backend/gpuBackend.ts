// gpuBackend.ts — the statistics on the GPU, through WebGPU.
// The data is copied to the GPU once (again when it changes); a job then sends its settings, runs the compute
// shader over every voxel (chainShader.ts) and reads the two result volumes back.
// A few jobs may be in flight at once (the two routes of one view): each has its own small buffers (a lane).
import type { Ensemble } from '../data/ensemble';
import { modeGap, shiftInvariant, type ChainResult } from '../stats/chain';
import { Slide } from '../stats/slide';
import { GONE, GROUP, RHO_ID, SIGMA_ID, chainShader } from './chainShader';
import { Unsupported, type ChainJob, type StatsBackend } from './job';

/** groups of invocations in one row (a row may not be longer than 65535 groups) */
const ROW_GROUPS = 1024;
/** jobs in flight at once */
const LANES = 4;
/** values copied to the GPU in one write (64 MB) */
const UPLOAD_VALUES = 1 << 24;
// what every WebGPU device offers without asking
const DEFAULT_BINDING_BYTES = 134217728;
const DEFAULT_BUFFER_BYTES = 268435456;

const mb = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;

/**
 * Opens the GPU for the statistics of `ens`. Throws Unsupported when this computer cannot do it: no WebGPU in the
 * browser, no GPU (a software renderer does not count unless `software`), or data larger than the GPU's buffers.
 */
export async function createGpuBackend(
  ens: Ensemble,
  o: { software: boolean },
): Promise<StatsBackend> {
  if (!('gpu' in navigator) || !navigator.gpu) throw new Unsupported('this browser has no WebGPU');
  let adapter: GPUAdapter | null = null;
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  } catch {
    adapter = null;
  }
  if (!adapter) throw new Unsupported('no GPU was found');
  const info = adapter.info;
  const isSoftware =
    info?.isFallbackAdapter ??
    (adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter ??
    false;
  if (isSoftware && !o.software)
    throw new Unsupported('only a software renderer was found, no GPU');

  const need = ens.data.byteLength;
  const room = Math.min(adapter.limits.maxStorageBufferBindingSize, adapter.limits.maxBufferSize);
  if (room < need)
    throw new Unsupported(`the data (${mb(need)}) is larger than this GPU's buffers (${mb(room)})`);
  const requiredLimits: Record<string, number> = {};
  if (need > DEFAULT_BINDING_BYTES) requiredLimits.maxStorageBufferBindingSize = need;
  if (need > DEFAULT_BUFFER_BYTES) requiredLimits.maxBufferSize = need;
  const device = await adapter.requestDevice({ requiredLimits });

  const longest = Math.max(ens.M, ens.T);
  const module = device.createShaderModule({ code: chainShader(longest) });
  const errors = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (errors.length) {
    device.destroy();
    throw new Error(`the statistics shader did not compile: ${errors[0].message}`);
  }
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  });
  const name = (info?.description || `${info?.vendor ?? ''} ${info?.architecture ?? ''}`).trim();
  return new GpuBackend(device, pipeline, longest, `GPU${name ? ' · ' + name : ''}`);
}

/** What one job in flight needs for itself: its settings, its result, and the buffer the result is read from. */
interface Lane {
  busy: boolean;
  job: GPUBuffer;
  whole: GPUBuffer;
  reals: GPUBuffer;
  result: GPUBuffer;
  read: GPUBuffer;
  bind: GPUBindGroup;
}

class GpuBackend implements StatsBackend {
  readonly kind = 'gpu' as const;
  /** set once the device cannot be used any more: every job then fails with it */
  private gone: string | null = null;
  // the data on the GPU: which, and its size (runs | steps | voxels)
  private dataKey = '';
  private shape = '';
  private values: GPUBuffer | null = null;
  private lanes: Lane[] = [];
  private waiters: (() => void)[] = [];

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
    private readonly longest: number,
    readonly label: string,
  ) {
    void device.lost.then((lost) => {
      this.gone ??= `the GPU stopped (${lost.message || lost.reason || 'device lost'})`;
    });
  }

  async chain(job: ChainJob): Promise<ChainResult> {
    const { ens, sel, route } = job;
    const { M, T, N3 } = ens;
    const nRuns = sel.runs.length;
    const nSteps = sel.steps.length;
    if (this.gone) throw new Error(this.gone);
    if (nRuns === 0 || nSteps === 0 || N3 === 0)
      return { first: new Float32Array(N3), final: new Float32Array(N3) };
    if (Math.max(M, T) > this.longest)
      throw new Error('the data has more runs or steps than prepared for');

    // wait for a free lane; a job that brings data of another size waits for every job on the buffers in use
    const shape = `${M}|${T}|${N3}`;
    for (;;) {
      if (this.gone) throw new Error(this.gone);
      const busy = this.lanes.filter((l) => l.busy).length;
      if (shape !== this.shape ? busy === 0 : busy < LANES) break;
      await new Promise<void>((r) => this.waiters.push(r));
    }

    // from here to the questions put to the GPU nothing waits: the jobs reach the GPU in the order they came
    const device = this.device;
    const bytes = 2 * N3 * 4;
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    let lane: Lane | null = null;
    let thrown: unknown = null;
    try {
      this.takeData(job, shape);
      lane = this.lanes.find((l) => !l.busy) ?? this.addLane(M, T, N3);
      lane.busy = true;
      // the settings: the selection, the slide's table and the run parameters
      const slide = new Slide(ens, job.delta);
      const { valid, i0, w } = slide.table;
      const whole = new Uint32Array(M + T + M * T);
      whole.set(sel.runs, 0);
      whole.set(sel.steps, M);
      const reals = new Float32Array(M + M * T);
      reals.set(ens.params, 0);
      for (let k = 0; k < M * T; k++) {
        whole[M + T + k] = valid[k] ? i0[k] : GONE;
        reals[M + k] = w[k];
      }
      const groups = Math.ceil(N3 / GROUP);
      const across = Math.min(groups, ROW_GROUPS);
      const head = new ArrayBuffer(64);
      const u = new Uint32Array(head);
      const i = new Int32Array(head);
      u[0] = N3;
      u[1] = M;
      u[2] = T;
      u[3] = nRuns;
      u[4] = nSteps;
      u[5] = job.order === 'mf' ? 0 : 1;
      u[6] = RHO_ID[route.rho];
      u[7] = SIGMA_ID[route.sigma];
      i[8] = route.oneRun;
      i[9] = sel.runs.indexOf(route.oneRun);
      u[10] = Math.min(Math.max(sel.tNow, 0), T - 1);
      u[11] = slide.identity ? 1 : 0;
      u[12] = nSteps === T && shiftInvariant(route.sigma) ? 1 : 0;
      u[13] = across * GROUP;
      new Float32Array(head)[14] = sel.h;
      new Float32Array(head)[15] = modeGap(ens, job.order, route.sigma);
      device.queue.writeBuffer(lane.job, 0, head);
      device.queue.writeBuffer(lane.whole, 0, whole);
      device.queue.writeBuffer(lane.reals, 0, reals);

      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, lane.bind);
      pass.dispatchWorkgroups(across, Math.ceil(groups / across));
      pass.end();
      encoder.copyBufferToBuffer(lane.result, 0, lane.read, 0, bytes);
      device.queue.submit([encoder.finish()]);
    } catch (err) {
      thrown = err;
    }
    try {
      // the GPU's answers are asked for together (each answer waited for alone costs a trip to the GPU's process)
      const read = thrown || !lane ? null : lane.read;
      const [noMemory, invalid, mapped] = await Promise.all([
        device.popErrorScope(),
        device.popErrorScope(),
        read
          ? read.mapAsync(GPUMapMode.READ, 0, bytes).then(
              () => true,
              () => false,
            )
          : false,
      ]);
      if (thrown) throw thrown;
      const refused = noMemory ?? invalid;
      if (refused || !read || !mapped) {
        if (mapped) read?.unmap();
        this.dataKey = ''; // the data may not have arrived
        throw new Error(
          `the GPU refused the job: ${refused?.message ?? 'its result could not be read'}`,
        );
      }
      const got = new Float32Array(read.getMappedRange(0, bytes));
      const out = { first: got.slice(0, N3), final: got.slice(N3, 2 * N3) };
      read.unmap();
      return out;
    } finally {
      if (lane) lane.busy = false;
      this.waiters.splice(0).forEach((go) => go());
    }
  }

  /** Copies the job's data to the GPU, unless it is the data already there. */
  private takeData(job: ChainJob, shape: string): void {
    if (job.dataKey === this.dataKey) return;
    const { data } = job.ens;
    // the shader cannot tell a missing value (NaN) from a number: such data stays on the CPU
    for (let k = 0; k < data.length; k++)
      if (data[k] !== data[k]) throw new Unsupported('the data has missing values (NaN)');
    if (shape !== this.shape) {
      this.freeData(); // (no job is in flight: chain waited for that)
      this.values = this.device.createBuffer({
        size: data.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.shape = shape;
    }
    for (let at = 0; at < data.length; at += UPLOAD_VALUES)
      this.device.queue.writeBuffer(
        this.values!,
        at * 4,
        data as Float32Array<ArrayBuffer>,
        at,
        Math.min(UPLOAD_VALUES, data.length - at),
      );
    this.dataKey = job.dataKey;
  }

  private addLane(M: number, T: number, N3: number): Lane {
    const device = this.device;
    const buffer = (size: number, usage: number) => device.createBuffer({ size, usage });
    const READ = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    const job = buffer(64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const whole = buffer((M + T + M * T) * 4, READ);
    const reals = buffer((M + M * T) * 4, READ);
    const result = buffer(2 * N3 * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const read = buffer(2 * N3 * 4, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const bind = device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [job, this.values!, whole, reals, result].map((b, binding) => ({
        binding,
        resource: { buffer: b },
      })),
    });
    const lane = { busy: false, job, whole, reals, result, read, bind };
    this.lanes.push(lane);
    return lane;
  }

  private freeData(): void {
    for (const l of this.lanes)
      for (const b of [l.job, l.whole, l.reals, l.result, l.read]) b.destroy();
    this.lanes = [];
    this.values?.destroy();
    this.values = null;
    this.shape = '';
    this.dataKey = '';
  }

  dispose(): void {
    this.gone ??= 'the GPU back end was closed';
    this.freeData();
    this.device.destroy();
    this.waiters.splice(0).forEach((go) => go());
  }
}
