// slide.ts — δ, the time alignment: each run is slid in time by δ_e steps before the statistics.
// δ_e = blend · ( κ · (p_e − p0) + extra_e )   (κ: one timing law for all runs; extra: a free offset per run;
// blend: 0 = raw, 1 = fully aligned)
// The slid run at time t reads the original at t + δ_e, blending the two nearest steps.
// Off the run's own time range the value is missing (NaN), as in the Unity viewer.
import { valueAt, type Ensemble } from '../data/ensemble';

export interface DeltaSettings {
  kappa: number;
  p0: number;
  extra: number[];
  blend: number;
}

export const noDelta = (M: number, params: number[]): DeltaSettings => ({
  kappa: 0,
  p0: params.length ? 0.5 * (Math.min(...params) + Math.max(...params)) : 0,
  extra: new Array(M).fill(0),
  blend: 1,
});

export function deltaOf(d: DeltaSettings, params: number[], e: number): number {
  return (d.blend ?? 1) * (d.kappa * (params[e] - d.p0) + (d.extra[e] ?? 0));
}

export function isNoDelta(d: DeltaSettings, params: number[]): boolean {
  return params.every((_, e) => Math.abs(deltaOf(d, params, e)) < 1e-6);
}

/** Prepared once per δ setting; then `get` is fast. */
export class Slide {
  private readonly valid: Uint8Array;
  private readonly i0: Int32Array;
  private readonly w: Float32Array;
  readonly identity: boolean;

  constructor(
    private readonly ens: Ensemble,
    d: DeltaSettings,
  ) {
    const { M, T } = ens;
    this.valid = new Uint8Array(M * T);
    this.i0 = new Int32Array(M * T);
    this.w = new Float32Array(M * T);
    this.identity = isNoDelta(d, ens.params);
    for (let e = 0; e < M; e++) {
      const de = deltaOf(d, ens.params, e);
      for (let t = 0; t < T; t++) {
        const s = t + de;
        const k = e * T + t;
        if (s < -1e-6 || s > T - 1 + 1e-6) continue;
        const c = Math.min(Math.max(s, 0), T - 1);
        const i = Math.min(Math.floor(c), Math.max(T - 2, 0));
        this.valid[k] = 1;
        this.i0[k] = i;
        this.w[k] = c - i;
      }
    }
  }

  /**
   * The prepared table, one entry per run and step (index e * T + t): whether the slid run has a value there, the
   * step it reads, and how far towards the next step. For the GPU, which reads the data itself (backend/).
   */
  get table(): { valid: Uint8Array; i0: Int32Array; w: Float32Array } {
    return { valid: this.valid, i0: this.i0, w: this.w };
  }

  /** Run e at time t, voxel v, without the slide (the original data). */
  raw(e: number, t: number, v: number): number {
    return valueAt(this.ens, e, t, v);
  }

  /** Run e at time t, voxel v, after the slide (NaN when slid off the run's time range). */
  get(e: number, t: number, v: number): number {
    if (this.identity) return valueAt(this.ens, e, t, v);
    const k = e * this.ens.T + t;
    if (!this.valid[k]) return NaN;
    const i = this.i0[k];
    const w = this.w[k];
    const a = valueAt(this.ens, e, i, v);
    return w < 1e-6
      ? a
      : (1 - w) * a + w * valueAt(this.ens, e, Math.min(i + 1, this.ens.T - 1), v);
  }
}

// ---------------------------------------------------------------- Auto δ and Auto κ (at one voxel)

/** A run's event time at voxel v: the centroid of the steps at or above half its peak (NaN: no signal). */
export function peakCentroid(ens: Ensemble, e: number, v: number): number {
  let mx = 0;
  for (let t = 0; t < ens.T; t++) mx = Math.max(mx, valueAt(ens, e, t, v));
  if (mx <= 0) return NaN;
  let sw = 0;
  let st = 0;
  for (let t = 0; t < ens.T; t++) {
    const x = valueAt(ens, e, t, v);
    if (x >= 0.5 * mx) {
      sw += x;
      st += x * t;
    }
  }
  return sw > 0 ? st / sw : NaN;
}

/** Free offsets δ̂: each run's event time relative to the mean of the runs that have a peak. */
export function freeOffsets(ens: Ensemble, runs: number[], v: number): number[] {
  const d = new Array(ens.M).fill(0);
  const pk = runs.map((e) => peakCentroid(ens, e, v));
  const ok = runs.filter((_, k) => !Number.isNaN(pk[k]));
  if (!ok.length) return d;
  const m = pk.filter((x) => !Number.isNaN(x)).reduce((s, x) => s + x, 0) / ok.length;
  runs.forEach((e, k) => {
    if (!Number.isNaN(pk[k])) d[e] = pk[k] - m; // a later run needs a positive δ
  });
  return d;
}

/** Auto δ: a free offset per run, no law. */
export function autoDelta(ens: Ensemble, runs: number[], v: number): DeltaSettings {
  const base = noDelta(ens.M, ens.params);
  const T1 = ens.T - 1;
  base.extra = freeOffsets(ens, runs, v).map((x) => Math.max(-T1, Math.min(T1, x)));
  return base;
}

/** Auto κ: fit the timing law δ_e = κ (p_e − p0) to the free offsets. `note` explains a failure. */
export function autoKappa(
  ens: Ensemble,
  runs: number[],
  v: number,
  kappaRange = 20,
): { delta: DeltaSettings; note: string } {
  const d = freeOffsets(ens, runs, v);
  const used = runs.filter((e) => !Number.isNaN(peakCentroid(ens, e, v)));
  const base = noDelta(ens.M, ens.params);
  if (used.length < 2)
    return { delta: base, note: `κ̂ needs at least 2 runs with a peak here; found ${used.length}.` };
  const P = ens.params;
  const pm = used.reduce((s, e) => s + P[e], 0) / used.length;
  const dm = used.reduce((s, e) => s + d[e], 0) / used.length;
  let sxy = 0;
  let sxx = 0;
  for (const e of used) {
    sxy += (P[e] - pm) * (d[e] - dm);
    sxx += (P[e] - pm) * (P[e] - pm);
  }
  const k = sxx > 0 ? sxy / sxx : 0;
  base.kappa = Math.max(-kappaRange, Math.min(kappaRange, k));
  base.p0 = Math.abs(k) > 1e-6 ? pm - dm / k : pm;
  return {
    delta: base,
    note: `κ̂ = ${base.kappa.toFixed(2)} steps per unit p (p0 = ${base.p0.toFixed(2)}), from ${used.length} runs`,
  };
}
