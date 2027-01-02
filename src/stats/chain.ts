// chain.ts — the statistics on whole volumes (every voxel) and on one voxel (the core table).
//
// Member first (MF): ρ across the runs at every time step → one curve per voxel → σ over time.
// Time first  (TF): σ over time on every run → one number per run per voxel → ρ across the runs.
// TF − MF is the order gap.
import type { Ensemble } from '../data/ensemble';
import { rho, sigma, timeUnits, type RunOp, type TimeOp } from './ops';
import type { Slide } from './slide';

/** Which runs and time steps take part. */
export interface Selection {
  /** selected runs, in order */
  runs: number[];
  /** shown time steps, in order */
  steps: number[];
  /** the current time step (for "scrub") */
  tNow: number;
  /** threshold for "frac > h" */
  h: number;
}

/** One route's two operations. */
export interface Route {
  rho: RunOp;
  sigma: TimeOp;
  /** for ρ = "one run": which run */
  oneRun: number;
}

export interface ChainResult {
  /** the first step's volume: MF = ρ at each step, overlaid over time (max); TF = σ of each run, overlaid over runs (max) */
  first: Float32Array;
  /** the final result */
  final: Float32Array;
}

// σ that read a run's whole timeline the same with or without the slide (mean, max, min of a shifted run)
export const shiftInvariant = (s: TimeOp) =>
  s === 'mean' || s === 'max' || s === 'min' || s === 'none';

/** "modes": two groups are apart by more than this share of the scale the values are on */
export const MODE_GAP = 0.1;
/**
 * The smallest gap between two groups for "modes", on the scale of the numbers Over Runs meets: data values (member
 * first, or time first after a value-keeping σ) or a share / time (time first after frac or argmax: 0..1).
 */
export function modeGap(ens: Ensemble, order: 'mf' | 'tf', s: TimeOp): number {
  const range = Math.max(ens.meta.data_max - ens.meta.data_min, 1e-9);
  if (order === 'tf' && timeUnits(s, 'data') === 'share') return MODE_GAP;
  return MODE_GAP * range;
}

/** Member first on every voxel. */
export function memberFirst(
  ens: Ensemble,
  slide: Slide,
  sel: Selection,
  route: Route,
): ChainResult {
  const { N3 } = ens;
  const first = new Float32Array(N3);
  const final = new Float32Array(N3);
  const nE = sel.runs.length;
  const nC = sel.steps.length;
  if (nE === 0 || nC === 0) return { first, final };
  const vals = new Float64Array(nE);
  const params = new Float64Array(nE);
  sel.runs.forEach((e, k) => (params[k] = ens.params[e]));
  const oneIndex = sel.runs.indexOf(route.oneRun);
  const curve = new Float64Array(nC);
  const scratch = new Float64Array(Math.max(nC, nE));
  const rctx = { h: sel.h, params, oneIndex, gap: modeGap(ens, 'mf', route.sigma) };
  const tctx = { h: sel.h, scrubIndex: 0, noPeakZero: true };

  const runsAt = (t: number, v: number): number => {
    for (let k = 0; k < nE; k++) {
      const x = slide.get(sel.runs[k], t, v);
      if (Number.isNaN(x)) return NaN; // a slid run has no value here: this step is left out
      vals[k] = x;
    }
    return rho(route.rho, vals, nE, rctx);
  };

  for (let v = 0; v < N3; v++) {
    let mx = -Infinity;
    for (let j = 0; j < nC; j++) {
      const r = runsAt(sel.steps[j], v);
      curve[j] = r;
      if (r > mx) mx = r;
    }
    first[v] = Number.isFinite(mx) ? mx : 0;
    const s =
      route.sigma === 'scrub' ? runsAt(sel.tNow, v) : sigma(route.sigma, curve, nC, tctx, scratch);
    final[v] = Number.isNaN(s) ? 0 : s;
  }
  return { first, final };
}

/** Time first on every voxel. */
export function timeFirst(ens: Ensemble, slide: Slide, sel: Selection, route: Route): ChainResult {
  const { N3, T } = ens;
  const first = new Float32Array(N3);
  const final = new Float32Array(N3);
  const nE = sel.runs.length;
  const nC = sel.steps.length;
  if (nE === 0 || nC === 0) return { first, final };
  const series = new Float64Array(nC);
  const scratch = new Float64Array(Math.max(nC, nE));
  const vals = new Float64Array(nE);
  const params = new Float64Array(nE);
  const tctx = { h: sel.h, scrubIndex: 0, noPeakZero: false };
  const gap = modeGap(ens, 'tf', route.sigma);
  const wholeTimeline = nC === T;
  const raw = wholeTimeline && shiftInvariant(route.sigma); // the slide changes nothing here

  for (let v = 0; v < N3; v++) {
    let n = 0;
    let over = 0;
    let oneIndex = -1;
    for (const e of sel.runs) {
      let s: number;
      if (route.sigma === 'scrub') s = slide.get(e, sel.tNow, v);
      else {
        for (let j = 0; j < nC; j++) {
          const t = sel.steps[j];
          series[j] = raw ? slide.raw(e, t, v) : slide.get(e, t, v);
        }
        s = sigma(route.sigma, series, nC, tctx, scratch);
      }
      if (Number.isNaN(s)) continue; // no value (or no peak) for this run: left out
      if (e === route.oneRun) oneIndex = n;
      params[n] = ens.params[e];
      vals[n++] = s;
      if (s > over) over = s;
    }
    first[v] = over;
    const r = n > 0 ? rho(route.rho, vals, n, { h: sel.h, params, oneIndex, gap }) : 0;
    final[v] = Number.isNaN(r) ? 0 : r;
  }
  return { first, final };
}

/** The original data, composed for display: the largest value over the chosen runs and steps. */
export interface ComposeOptions {
  /** with the slide (the δ step) or without (the original) */
  slid: boolean;
  /** trail: earlier steps fading and shrinking (Current timeline only) */
  trail: boolean;
  trailLength: number;
  trailEndSize: number;
  /** which key to keep for colouring by run or time */
  colorBy: 'value' | 'run' | 'time';
}

export interface Composed {
  values: Float32Array;
  /** run index or time step of the value shown at each voxel (−1 = nothing) */
  keys: Float32Array;
}

export function compose(ens: Ensemble, slide: Slide, sel: Selection, o: ComposeOptions): Composed {
  const { N3, X, Y, Z } = ens;
  const values = new Float32Array(N3);
  const keys = new Float32Array(N3).fill(-1);
  const read = (e: number, t: number, v: number) =>
    o.slid ? slide.get(e, t, v) : slide.raw(e, t, v);
  const keyOf = (e: number, t: number) => (o.colorBy === 'time' ? t : e);

  for (const e of sel.runs) {
    for (const t of sel.steps) {
      for (let v = 0; v < N3; v++) {
        const x = read(e, t, v);
        if (x > values[v]) {
          values[v] = x;
          keys[v] = keyOf(e, t);
        }
      }
    }
    if (!o.trail || sel.steps.length !== 1) continue;
    // the trail: the steps before the current one, fainter and smaller about their own centre
    const t0 = sel.steps[0];
    for (let k = 1; k <= o.trailLength; k++) {
      const tk = t0 - k;
      if (tk < 0) break;
      const w = 1 - k / (o.trailLength + 1);
      const sc = 1 - ((1 - o.trailEndSize) * k) / o.trailLength;
      // centre of mass of that step
      let cx = 0;
      let cy = 0;
      let cz = 0;
      let sw = 0;
      for (let z = 0, v = 0; z < Z; z++)
        for (let y = 0; y < Y; y++)
          for (let x = 0; x < X; x++, v++) {
            const a = read(e, tk, v);
            if (a > 0) {
              cx += a * x;
              cy += a * y;
              cz += a * z;
              sw += a;
            }
          }
      if (sw <= 0) continue;
      cx /= sw;
      cy /= sw;
      cz /= sw;
      const inv = 1 / Math.max(sc, 0.05);
      for (let z = 0, v = 0; z < Z; z++)
        for (let y = 0; y < Y; y++)
          for (let x = 0; x < X; x++, v++) {
            const a =
              w *
              sampleTrilinear(
                (xx, yy, zz) => read(e, tk, (zz * Y + yy) * X + xx),
                X,
                Y,
                Z,
                cx + (x - cx) * inv,
                cy + (y - cy) * inv,
                cz + (z - cz) * inv,
              );
            if (a > values[v]) {
              values[v] = a;
              keys[v] = keyOf(e, tk);
            }
          }
    }
  }
  return { values, keys };
}

function sampleTrilinear(
  at: (x: number, y: number, z: number) => number,
  X: number,
  Y: number,
  Z: number,
  x: number,
  y: number,
  z: number,
): number {
  if (x < 0 || y < 0 || z < 0 || x > X - 1 || y > Y - 1 || z > Z - 1) return 0;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const x1 = Math.min(x0 + 1, X - 1);
  const y1 = Math.min(y0 + 1, Y - 1);
  const z1 = Math.min(z0 + 1, Z - 1);
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  const c = (a: number, b: number, f: number) => a + (b - a) * f;
  return c(
    c(c(at(x0, y0, z0), at(x1, y0, z0), fx), c(at(x0, y1, z0), at(x1, y1, z0), fx), fy),
    c(c(at(x0, y0, z1), at(x1, y0, z1), fx), c(at(x0, y1, z1), at(x1, y1, z1), fx), fy),
    fz,
  );
}

// ---------------------------------------------------------------- one voxel: the core table

export interface VoxelTable {
  /** value of each run at each time step (after δ): grid[e][t] */
  grid: number[][];
  /** ρ across the selected runs at every time step (the strip over the table, member first) */
  rowStrip: number[];
  /** σ over the shown steps on each run (the column beside the table, time first); NaN = not selected / no value */
  colStrip: number[];
  /** member-first and time-first final values, and their gap */
  mf: number;
  tf: number;
  gap: number;
}

export function voxelTable(
  ens: Ensemble,
  slide: Slide,
  sel: Selection,
  route: Route,
  v: number,
): VoxelTable {
  const { M, T } = ens;
  const grid = Array.from({ length: M }, (_, e) =>
    Array.from({ length: T }, (_, t) => slide.get(e, t, v)),
  );
  const nE = sel.runs.length;
  const nC = sel.steps.length;
  const vals = new Float64Array(Math.max(nE, 1));
  const params = new Float64Array(Math.max(nE, 1));
  sel.runs.forEach((e, k) => (params[k] = ens.params[e]));
  const scratch = new Float64Array(Math.max(T, M));

  const rhoAt = (t: number): number => {
    if (nE === 0) return NaN;
    for (let k = 0; k < nE; k++) {
      const x = grid[sel.runs[k]][t];
      if (Number.isNaN(x)) return NaN;
      vals[k] = x;
    }
    return rho(route.rho, vals, nE, {
      h: sel.h,
      params,
      oneIndex: sel.runs.indexOf(route.oneRun),
      gap: modeGap(ens, 'mf', route.sigma),
    });
  };
  const rowStrip = Array.from({ length: T }, (_, t) => rhoAt(t));

  const sigmaOf = (series: number[], noPeakZero: boolean, now: number): number => {
    if (route.sigma === 'scrub') return now;
    return sigma(
      route.sigma,
      series,
      series.length,
      { h: sel.h, scrubIndex: 0, noPeakZero },
      scratch,
    );
  };
  const mf =
    nC > 0
      ? sigmaOf(
          sel.steps.map((t) => rowStrip[t]),
          true,
          rowStrip[sel.tNow],
        )
      : NaN;

  const colStrip = new Array<number>(M).fill(NaN);
  for (const e of sel.runs) {
    if (nC === 0) continue;
    colStrip[e] = sigmaOf(
      sel.steps.map((t) => grid[e][t]),
      false,
      grid[e][sel.tNow],
    );
  }
  const kept = sel.runs.filter((e) => !Number.isNaN(colStrip[e]));
  const keptVals = new Float64Array(Math.max(kept.length, 1));
  const keptParams = new Float64Array(Math.max(kept.length, 1));
  kept.forEach((e, k) => {
    keptVals[k] = colStrip[e];
    keptParams[k] = ens.params[e];
  });
  const tf = kept.length
    ? rho(route.rho, keptVals, kept.length, {
        h: sel.h,
        params: keptParams,
        oneIndex: kept.indexOf(route.oneRun),
        gap: modeGap(ens, 'tf', route.sigma),
      })
    : NaN;
  return { grid, rowStrip, colStrip, mf, tf, gap: tf - mf };
}
