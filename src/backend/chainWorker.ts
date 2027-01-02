// chainWorker.ts — one CPU thread of the worker back end (workerBackend.ts).
// It keeps its part of the data (a run of voxels of every run and time step) and runs the jobs on it with the same
// code as the main thread (job.ts → stats/chain.ts).
import { makeEnsemble, type Ensemble, type EnsembleMeta } from '../data/ensemble';
import { runChain, type ChainSpec } from './job';

export type ToWorker =
  | { type: 'hello' }
  | { type: 'data'; meta: EnsembleMeta; data: Float32Array }
  | { type: 'chain'; id: number; spec: ChainSpec };
export type FromWorker =
  | { type: 'ready' }
  | { type: 'done'; id: number; first: Float32Array; final: Float32Array }
  | { type: 'error'; id: number; message: string };

// (the page's types are in use, not a worker's: this is the part of the worker's own scope used here)
const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
};

let ens: Ensemble | null = null;

scope.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'hello') scope.postMessage({ type: 'ready' });
  else if (m.type === 'data') ens = makeEnsemble(m.meta, m.data);
  else {
    try {
      if (!ens) throw new Error('a job arrived before the data');
      const r = runChain(ens, m.spec);
      scope.postMessage({ type: 'done', id: m.id, first: r.first, final: r.final }, [
        r.first.buffer,
        r.final.buffer,
      ]);
    } catch (err) {
      scope.postMessage({ type: 'error', id: m.id, message: String(err) });
    }
  }
};
