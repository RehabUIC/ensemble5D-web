// statsBackend.ts — picks where the statistics on whole volumes run, when the app loads:
//   1. the GPU, through WebGPU            (gpuBackend.ts)     when the browser has WebGPU and the computer a GPU
//   2. the CPU's threads, as web workers  (workerBackend.ts)  otherwise
//   3. the main thread                    (job.ts)            when not even workers start (a page opened from disk)
// A back end is used only after it has given the CPU's results on a sample of the data. Should it fail later (the
// GPU can be lost, a thread can stop), the next one takes over and the job is run again: the statistics keep
// working, only slower.
import { pickVoxels, type Ensemble } from '../data/ensemble';
import type { ChainResult } from '../stats/chain';
import { createGpuBackend } from './gpuBackend';
import {
  Unsupported,
  runChain,
  type BackendKind,
  type ChainJob,
  type ChainSpec,
  type StatsBackend,
} from './job';
import { createWorkerBackend } from './workerBackend';

/** `auto`, or the fastest back end to try (the slower ones still stand behind it). */
export type Wanted = 'auto' | BackendKind;

interface Maker {
  name: string;
  make: () => Promise<StatsBackend>;
}

const mainBackend = (): StatsBackend => ({
  kind: 'main',
  label: 'CPU · main thread',
  chain: async (job) => runChain(job.ens, job),
  dispose: () => undefined,
});

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Checks the computer and opens the fastest back end that works for `ens`.
 * `wanted` (the page's ?compute=gpu / threads / main) starts lower in the list; with `gpu` a software renderer
 * counts as a GPU (for trying the GPU path on a computer without one).
 */
export function createStatsBackend(ens: Ensemble, wanted: Wanted = 'auto'): Promise<Stats> {
  const makers: Maker[] = [
    {
      name: 'GPU',
      make: async () => checked(await createGpuBackend(ens, { software: wanted === 'gpu' }), ens),
    },
    { name: 'CPU threads', make: async () => checked(await createWorkerBackend(), ens) },
    { name: 'Main thread', make: async () => mainBackend() },
  ];
  const from = wanted === 'threads' ? 1 : wanted === 'main' ? 2 : 0;
  return Stats.open(makers.slice(from));
}

/** The back end in use, with the slower ones behind it. */
export class Stats implements StatsBackend {
  private current!: StatsBackend;
  private replacing: Promise<void> | null = null;
  /** why faster back ends are not in use (for the page) */
  readonly notes: string[] = [];
  /** called when another back end has taken over */
  onChange: () => void = () => undefined;

  private constructor(private readonly makers: Maker[]) {}

  static async open(makers: Maker[]): Promise<Stats> {
    const s = new Stats(makers);
    await s.next();
    return s;
  }

  get kind(): BackendKind {
    return this.current.kind;
  }
  get label(): string {
    return this.current.label;
  }

  /** Opens the next back end of the list that works. */
  private async next(): Promise<void> {
    for (;;) {
      const maker = this.makers.shift();
      if (!maker) throw new Error('no way to compute the statistics is left');
      try {
        this.current = await maker.make();
        return;
      } catch (err) {
        this.notes.push(`${maker.name} not used: ${reason(err)}.`);
        if (!(err instanceof Unsupported))
          console.warn(`[statistics] ${maker.name} not used:`, err);
      }
    }
  }

  async chain(job: ChainJob): Promise<ChainResult> {
    for (;;) {
      const used = this.current;
      try {
        return await used.chain(job);
      } catch (err) {
        if (used === this.current && this.makers.length === 0) throw err; // nothing slower is left
        await this.replace(used, err);
      }
    }
  }

  /** `failed` cannot be used any more: the next back end takes over (once, however many jobs failed with it). */
  private replace(failed: StatsBackend, err: unknown): Promise<void> {
    if (this.current !== failed) return Promise.resolve();
    this.replacing ??= (async () => {
      console.warn(`[statistics] ${failed.label} stopped:`, err);
      this.notes.push(`${failed.label} stopped: ${reason(err)}.`);
      failed.dispose();
      await this.next();
      this.onChange();
    })().finally(() => (this.replacing = null));
    return this.replacing;
  }

  dispose(): void {
    this.current.dispose();
  }
}

// ---------------------------------------------------------------- the check before a back end is used

const SAMPLE = 256;
/** how many of the sample's values may differ (near-ties fall either way in 32 bits) */
const MAY_DIFFER = 0.03;

/**
 * Runs a few jobs on a sample of the data, on the back end and on the CPU here, and compares. The jobs cover
 * both orders, a slide, and every kind of operation. Throws when the back end's results are not the CPU's.
 */
async function checked(b: StatsBackend, ens: Ensemble): Promise<StatsBackend> {
  try {
    const sample = sampleOf(ens);
    const all = (n: number) => Array.from({ length: n }, (_, k) => k);
    const sel = { runs: all(ens.M), steps: all(ens.T), tNow: Math.floor(ens.T / 2), h: 0.5 };
    const still = { kappa: 0, p0: 0, extra: new Array<number>(ens.M).fill(0), blend: 1 };
    const slid = { ...still, extra: all(ens.M).map((e) => ((e % 3) - 1) * 0.6) };
    const one = Math.min(1, ens.M - 1);
    const specs: ChainSpec[] = [
      { order: 'mf', sel, delta: still, route: { rho: 'mean', sigma: 'max', oneRun: one } },
      { order: 'tf', sel, delta: still, route: { rho: 'mean', sigma: 'max', oneRun: one } },
      { order: 'mf', sel, delta: slid, route: { rho: 'std', sigma: 'argmax', oneRun: one } },
      { order: 'tf', sel, delta: slid, route: { rho: 'median', sigma: 'std', oneRun: one } },
      { order: 'mf', sel, delta: slid, route: { rho: 'frac', sigma: 'median', oneRun: one } },
      { order: 'tf', sel, delta: slid, route: { rho: 'slope', sigma: 'argmax', oneRun: one } },
      { order: 'mf', sel, delta: slid, route: { rho: 'one', sigma: 'scrub', oneRun: one } },
      { order: 'tf', sel, delta: slid, route: { rho: 'min', sigma: 'frac', oneRun: one } },
      // the robust spreads, the percentiles and the groups
      { order: 'mf', sel, delta: still, route: { rho: 'iqr', sigma: 'max', oneRun: one } },
      { order: 'tf', sel, delta: slid, route: { rho: 'mad', sigma: 'mean', oneRun: one } },
      { order: 'mf', sel, delta: slid, route: { rho: 'p90', sigma: 'median', oneRun: one } },
      { order: 'tf', sel, delta: still, route: { rho: 'p10', sigma: 'max', oneRun: one } },
      { order: 'mf', sel, delta: still, route: { rho: 'modes', sigma: 'max', oneRun: one } },
      { order: 'tf', sel, delta: slid, route: { rho: 'modes', sigma: 'argmax', oneRun: one } },
      // when the value first rises above h, how much it changes, how suddenly
      { order: 'tf', sel, delta: still, route: { rho: 'iqr', sigma: 'onset', oneRun: one } },
      { order: 'mf', sel, delta: slid, route: { rho: 'mean', sigma: 'onset', oneRun: one } },
      { order: 'tf', sel, delta: slid, route: { rho: 'mean', sigma: 'range', oneRun: one } },
      { order: 'mf', sel, delta: still, route: { rho: 'max', sigma: 'rise', oneRun: one } },
    ];
    for (const spec of specs) {
      const got = await b.chain({ ...spec, ens: sample, dataKey: 'check' });
      const want = runChain(sample, spec);
      const off = differing(got.first, want.first) + differing(got.final, want.final);
      if (off > MAY_DIFFER * 2 * sample.N3)
        throw new Error(
          `its results are not the CPU's (${spec.order}, ${spec.route.rho}, ${spec.route.sigma}: ` +
            `${off} of ${2 * sample.N3} values differ)`,
        );
    }
    return b;
  } catch (err) {
    b.dispose();
    throw err;
  }
}

/** Voxels spread over the volume, where there is something to see if possible; their values brought to 0..1. */
function sampleOf(ens: Ensemble): Ensemble {
  const { N3, M, T } = ens;
  const lo = ens.meta.data_min;
  const span = Math.max(ens.meta.data_max - lo, 1e-9);
  // voxels with a signal in the middle step of the first run
  const at = Math.floor(T / 2) * N3;
  const lit: number[] = [];
  for (let v = 0; v < N3; v++) if (ens.data[at + v] > lo + 0.05 * span) lit.push(v);
  const from = lit.length >= SAMPLE / 4 ? lit : Array.from({ length: N3 }, (_, v) => v);
  const n = Math.min(SAMPLE, from.length);
  const voxels = Array.from({ length: n }, (_, k) => from[Math.floor((k * from.length) / n)]);
  const sample = pickVoxels(ens, voxels);
  for (let i = 0; i < M * T * n; i++) sample.data[i] = (sample.data[i] - lo) / span;
  return sample;
}

/** How many values of `a` are not those of `b` (to about four digits). */
function differing(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (!(d <= 1e-3 * Math.max(Math.abs(a[i]), Math.abs(b[i])) + 2e-5)) n++;
  }
  return n;
}
