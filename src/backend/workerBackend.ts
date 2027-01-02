// workerBackend.ts — the statistics on the CPU's threads (web workers): what is used without a GPU.
// The volume is cut into as many runs of voxels as there are threads. Each thread keeps its part of the data
// (so the data is in memory twice) and works out its part of every job; the parts are put together here.
// The threads run the same code as the main thread, so the results are the same to the last digit.
import { sliceVoxels } from '../data/ensemble';
import type { ChainResult } from '../stats/chain';
import type { FromWorker, ToWorker } from './chainWorker';
import { Unsupported, type ChainJob, type StatsBackend } from './job';

const MAX_THREADS = 12;
const HELLO_MS = 8000;

/** Starts the threads (one core is left for the page). Throws Unsupported when the browser cannot run them. */
export async function createWorkerBackend(): Promise<StatsBackend> {
  if (typeof Worker === 'undefined') throw new Unsupported('this browser has no worker threads');
  const n = Math.min(Math.max((navigator.hardwareConcurrency || 2) - 1, 1), MAX_THREADS);
  const pool = new ThreadBackend(n);
  try {
    await pool.ready();
  } catch (err) {
    pool.dispose();
    throw new Unsupported(`the worker threads did not start (${String(err)})`);
  }
  return pool;
}

interface Waiting {
  left: number;
  ranges: [number, number][];
  out: ChainResult;
  resolve: (r: ChainResult) => void;
  reject: (err: Error) => void;
}

class ThreadBackend implements StatsBackend {
  readonly kind = 'threads' as const;
  readonly label: string;
  private readonly workers: Worker[] = [];
  private broken: Error | null = null;
  private dataKey = '';
  /** the voxels each thread holds: v0 .. v1 − 1 */
  private ranges: [number, number][] = [];
  private nextId = 1;
  private readonly waiting = new Map<number, Waiting>();
  private hellos = 0;
  private onHello: (() => void) | null = null;
  private onBroken: ((err: Error) => void) | null = null;

  constructor(n: number) {
    this.label = `CPU · ${n} thread${n === 1 ? '' : 's'}`;
    for (let k = 0; k < n; k++) {
      const w = new Worker(new URL('./chainWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev: MessageEvent<FromWorker>) => this.got(k, ev.data);
      w.onerror = (ev) => this.fail(new Error(ev.message || 'a worker thread stopped'));
      w.onmessageerror = () => this.fail(new Error('a worker thread sent something unreadable'));
      this.workers.push(w);
    }
  }

  /** Resolves once every thread has answered. */
  ready(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no answer')), HELLO_MS);
      this.onHello = () => {
        if (this.hellos < this.workers.length) return;
        clearTimeout(timer);
        resolve();
      };
      this.onBroken = (err) => {
        clearTimeout(timer);
        reject(err);
      };
      this.workers.forEach((w) => this.send(w, { type: 'hello' }));
    });
  }

  private send(w: Worker, m: ToWorker, transfer: Transferable[] = []): void {
    w.postMessage(m, transfer);
  }

  chain(job: ChainJob): Promise<ChainResult> {
    if (this.broken) return Promise.reject(this.broken);
    const { ens } = job;
    try {
      if (job.dataKey !== this.dataKey) {
        // each thread's part of the data: a copy, handed over (not copied again)
        const n = this.workers.length;
        this.ranges = this.workers.map((_, k) => [
          Math.floor((ens.N3 * k) / n),
          Math.floor((ens.N3 * (k + 1)) / n),
        ]);
        this.workers.forEach((w, k) => {
          const part = sliceVoxels(ens, this.ranges[k][0], this.ranges[k][1]);
          this.send(w, { type: 'data', meta: part.meta, data: part.data }, [part.data.buffer]);
        });
        this.dataKey = job.dataKey;
      }
      const id = this.nextId++;
      const { order, sel, route, delta } = job;
      return new Promise((resolve, reject) => {
        this.waiting.set(id, {
          left: this.workers.length,
          ranges: this.ranges,
          out: { first: new Float32Array(ens.N3), final: new Float32Array(ens.N3) },
          resolve,
          reject,
        });
        this.workers.forEach((w) =>
          this.send(w, { type: 'chain', id, spec: { order, sel, route, delta } }),
        );
      });
    } catch (err) {
      this.dataKey = '';
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private got(k: number, m: FromWorker): void {
    if (m.type === 'ready') {
      this.hellos++;
      this.onHello?.();
      return;
    }
    const job = this.waiting.get(m.id);
    if (!job) return;
    if (m.type === 'error') {
      this.fail(new Error(m.message));
      return;
    }
    job.out.first.set(m.first, job.ranges[k][0]);
    job.out.final.set(m.final, job.ranges[k][0]);
    if (--job.left > 0) return;
    this.waiting.delete(m.id);
    job.resolve(job.out);
  }

  /** A thread failed: this back end is not used any more; every waiting job fails with the reason. */
  private fail(err: Error): void {
    this.broken ??= err;
    this.onBroken?.(err);
    for (const job of this.waiting.values()) job.reject(err);
    this.waiting.clear();
  }

  dispose(): void {
    this.fail(new Error('the worker threads were closed'));
    this.workers.forEach((w) => w.terminate());
  }
}
