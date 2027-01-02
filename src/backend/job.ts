// job.ts — one piece of statistics work on a whole volume, and how it is done on the CPU.
// A job is plain data: it can be handed to the GPU, sent to a worker thread, or run here.
import type { Ensemble } from '../data/ensemble';
import {
  memberFirst,
  timeFirst,
  type ChainResult,
  type Route,
  type Selection,
} from '../stats/chain';
import { Slide, type DeltaSettings } from '../stats/slide';

/** One route on every voxel: member first (ρ, then σ) or time first (σ, then ρ). */
export interface ChainSpec {
  order: 'mf' | 'tf';
  sel: Selection;
  route: Route;
  /** the time alignment δ the runs are slid by first */
  delta: DeltaSettings;
}

export interface ChainJob extends ChainSpec {
  /** the values the job reads */
  ens: Ensemble;
  /** names the contents of `ens.data`: a back end that keeps its own copy takes the values again when it changes */
  dataKey: string;
}

/** The job on the CPU, in this thread: the reference every other way of running it has to match. */
export function runChain(ens: Ensemble, spec: ChainSpec): ChainResult {
  const slide = new Slide(ens, spec.delta);
  return spec.order === 'mf'
    ? memberFirst(ens, slide, spec.sel, spec.route)
    : timeFirst(ens, slide, spec.sel, spec.route);
}

/** Where the jobs run. */
export type BackendKind = 'gpu' | 'threads' | 'main';

/** One way of running the jobs. Every way gives the same results (the GPU's to about six digits). */
export interface StatsBackend {
  readonly kind: BackendKind;
  /** for the page: "GPU · …", "CPU · 7 threads" */
  readonly label: string;
  chain(job: ChainJob): Promise<ChainResult>;
  dispose(): void;
}

/** Thrown by a back end that cannot be used on this computer (expected, not a fault): the message says why. */
export class Unsupported extends Error {}
