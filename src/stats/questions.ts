// questions.ts — the question presets and the composition grammar behind the Analysis tab, ported from the Unity
// viewer's EnsembleQuestions.cs (itself from LocatedViewer). The formulas and rules are the same.
//
// The grammar on one voxel's (run × time) table F:
//   member-first  V_MF = σ_t ρ_e A_δ F      ρ over runs at each time (common support), then σ over time
//   time-first    V_TF = ρ_e σ_t A_δ F      σ along each run's own valid window, then ρ over runs
//   order gap     Δ    = V_TF − V_MF
//   alignment A_δ slides run e by δ_e = blend · ( κ (p_e − p0) + extra_e )   (linear inside a run only)
// Rules: R1 interpolate only along time inside one run; R2 missing samples stay missing; R3 alignment first.
import type { Ensemble } from '../data/ensemble';
import { iqr, mad, modes, quantile, type RunOp, type TimeOp } from './ops';
import { MODE_GAP } from './chain';

export const PRESET_Q = [
  'Where is consensus lost because runs do not peak together?',
  'Do runs disagree on how strongly the event peaks?',
  'What does the event look like in its own frame?',
  'Does a timing law explain the disagreement, and who breaks it?',
  'How sensitive is the timing to the parameter?',
  'Do runs exceed a threshold together or at different times?',
  'What does each regime look like?',
];
export const PRESET_READ = [
  'Γ_T = order gap of (mean, max). Bright = timing disagreement.',
  "std over runs of each run's peak (time-first; alignment has no effect). Bright = magnitude disagreement.",
  'mean of the aligned table at each time (σ = scrub), aligned by δ̂ at the picked voxel: a compact event where the raw mean showed a streak.',
  'κ̂ applied, then the residual order gap and the residual energy list. Noise floor = the law explains it; a few flagged runs = law + violators; residual changing with p = wrong law.',
  "slope of each run's peak time against p, per voxel (κ(x), steps per unit p), on the unaligned table (δ reset). Also see κ̂ after pressing it.",
  'Γ_A = order gap of (frac, max): fraction exceeding at some time − fraction exceeding together. Set the threshold below.',
  'mean at each time over the included runs only. Use the run cards to exclude the other regime(s).',
];
export const PER_VOXEL_QUESTION =
  "How sensitive is the timing to the parameter (exclude and mark outliers who don't have a peak at this voxel)";
export const PER_VOXEL_READ =
  "→ slope of each run's peak time against p at every voxel, using only the runs with one clear peak there; the others are this voxel's outliers.";
const MIN_PER_VOXEL_RUNS = 2;
const REFINE_STEPS = 5;

/** What a preset sets: its operations, order and gap, and what it does to the slides. */
/**
 * The questions shown as the Analytical view: the routes' operations and what the big volume shows.
 * 0: order gap of (mean over runs, max over time) → TF − MF.
 * 1: std over runs of each run's peak → the time-first route.
 */
export function questionView(i: number): {
  mfRho: RunOp;
  mfSigma: TimeOp;
  tfSigma: TimeOp;
  tfRho: RunOp;
  gapView: 'gap' | 'tf' | 'mf';
} | null {
  if (i === 0)
    return { mfRho: 'mean', mfSigma: 'max', tfSigma: 'max', tfRho: 'mean', gapView: 'gap' };
  if (i === 1) return { mfRho: 'std', mfSigma: 'max', tfSigma: 'max', tfRho: 'std', gapView: 'tf' };
  return null;
}

export function presetOps(i: number): {
  rho: RunOp;
  sigma: TimeOp;
  memberFirst: boolean;
  showGap: boolean;
  slides: 'keep' | 'autoDelta' | 'autoKappa' | 'reset';
} {
  switch (i) {
    case 0:
      return { rho: 'mean', sigma: 'max', memberFirst: true, showGap: true, slides: 'keep' };
    case 1:
      return { rho: 'std', sigma: 'max', memberFirst: false, showGap: false, slides: 'keep' };
    case 2:
      return {
        rho: 'mean',
        sigma: 'scrub',
        memberFirst: true,
        showGap: false,
        slides: 'autoDelta',
      };
    case 3:
      return { rho: 'mean', sigma: 'max', memberFirst: true, showGap: true, slides: 'autoKappa' };
    case 4:
      return { rho: 'slope', sigma: 'argmax', memberFirst: false, showGap: false, slides: 'reset' };
    case 5:
      return { rho: 'frac', sigma: 'max', memberFirst: true, showGap: true, slides: 'keep' };
    case 6:
      return { rho: 'mean', sigma: 'scrub', memberFirst: true, showGap: false, slides: 'keep' };
    default: // 7: the per-voxel timing question
      return { rho: 'slope', sigma: 'argmax', memberFirst: false, showGap: false, slides: 'keep' };
  }
}

export interface QuestionInputs {
  active: boolean[];
  timeOn: boolean[];
  time: number;
  voxel: [number, number, number];
  fracThreshold: number;
  useTheta: boolean;
  rho: RunOp;
  sigma: TimeOp;
  rhoTF: RunOp;
  sigmaTF: TimeOp;
  oneRun: number;
  oneRunTF: number;
  memberFirst: boolean;
  /**
   * The Analytical view's boxes in other orders: the left box (ρ_TF / σ_TF / oneRunTF, the "TF" value) member first,
   * the right box (ρ / σ / oneRun, the "MF" value) time first. Left out: the usual TF and MF.
   */
  leftMemberFirst?: boolean;
  rightTimeFirst?: boolean;
  showGap: boolean;
  perVoxel: boolean;
  kappa: number;
  p0: number;
  blend: number;
  extra: number[];
  fitRadius: number;
}

type Table = Float32Array; // M × T, index e * T + t

export class Questions {
  readonly M: number;
  readonly T: number;
  readonly X: number;
  readonly Y: number;
  readonly Z: number;
  readonly N3: number;
  readonly P: number[];
  readonly byP: number[];
  readonly sigmaHat: number;
  readonly names: string[];
  in!: QuestionInputs;

  // results
  V = new Float32Array(0);
  VMF = new Float32Array(0);
  VTF = new Float32Array(0);
  ambiguous = new Uint8Array(0);
  theta = 0;
  scaleLo = 0;
  scaleHi = 1;
  showsAbs = false;
  pickMF = NaN;
  pickTF = NaN;
  resE: number[] = [];
  resZ: number[] = [];
  resFlag: boolean[] = [];
  resNoSignal: boolean[] = [];
  resVoxels = 0;
  pvOutlier: boolean[] = [];
  pvUsed: number[] = [];
  pvSlope = NaN;
  pvPMean = 0;
  pvTMean = 0;
  pvSxy = 0;
  pvSxx = 0;
  note = '';

  private readonly data: Float32Array;
  private slValid = new Uint8Array(0);
  private slI0 = new Int32Array(0);
  private slW = new Float32Array(0);
  private readonly thetaCache = new Map<string, number>();
  private pickRaw: Table;
  private pickAl: Table;
  private readonly mBuf: Float64Array;
  private readonly pBuf: Float64Array;
  private readonly sBuf: Float64Array;

  constructor(ens: Ensemble) {
    this.M = ens.M;
    this.T = ens.T;
    this.X = ens.X;
    this.Y = ens.Y;
    this.Z = ens.Z;
    this.N3 = ens.N3;
    this.data = ens.data;
    this.P = ens.params;
    this.dataGap = MODE_GAP * Math.max(ens.meta.data_max - ens.meta.data_min, 1e-9);
    this.names = ens.runNames;
    this.sigmaHat = ens.meta.noise_sigma ?? 0;
    this.byP = this.P.map((_, e) => e).sort((a, b) => this.P[a] - this.P[b]);
    const n = Math.max(this.M, this.T, 8);
    this.mBuf = new Float64Array(n);
    this.pBuf = new Float64Array(n);
    this.sBuf = new Float64Array(n);
    this.pickRaw = new Float32Array(this.M * this.T);
    this.pickAl = new Float32Array(this.M * this.T);
  }

  get pMin(): number {
    return this.P[this.byP[0]];
  }
  get pMax(): number {
    return this.P[this.byP[this.M - 1]];
  }
  get perVoxelMode(): boolean {
    const q = this.in;
    return q.perVoxel && q.rho === 'slope' && q.sigma === 'argmax' && !q.memberFirst && !q.showGap;
  }
  delta(e: number): number {
    const q = this.in;
    return q.blend * (q.kappa * (this.P[e] - q.p0) + (q.extra[e] ?? 0));
  }
  activeCount(): number {
    return this.in.active.filter(Boolean).length;
  }
  alignmentIsNone(): boolean {
    for (let e = 0; e < this.M; e++)
      if (this.in.active[e] && Math.abs(this.delta(e)) > 1e-6) return false;
    return true;
  }
  private fullTimeline(): boolean {
    return this.in.timeOn.every(Boolean);
  }
  private shiftInvariant(s: TimeOp): boolean {
    return (
      s === 'mean' || s === 'max' || s === 'min' || s === 'median' || s === 'std' || s === 'frac'
    );
  }
  /** time-first with a shift-invariant σ over the whole run: the alignment changes nothing */
  inert(mf: boolean, s: TimeOp): boolean {
    return !mf && this.shiftInvariant(s) && this.fullTimeline();
  }
  private idx(x: number, y: number, z: number): number {
    return (z * this.Y + y) * this.X + x;
  }
  private D(e: number, t: number, v: number): number {
    return this.data[(e * this.T + t) * this.N3 + v];
  }

  // ---------------------------------------------------------------- the slide (R1, R2)
  private prepareSlide(): void {
    const { M, T } = this;
    if (this.slValid.length !== M * T) {
      this.slValid = new Uint8Array(M * T);
      this.slI0 = new Int32Array(M * T);
      this.slW = new Float32Array(M * T);
    }
    for (let e = 0; e < M; e++) {
      const d = this.delta(e);
      for (let t = 0; t < T; t++) {
        const s = t + d;
        const k = e * T + t;
        const ok = s >= -1e-6 && s <= T - 1 + 1e-6;
        this.slValid[k] = ok ? 1 : 0;
        if (!ok) continue;
        const c = Math.min(Math.max(s, 0), T - 1);
        const i = Math.min(Math.floor(c), Math.max(T - 2, 0));
        this.slI0[k] = i;
        this.slW[k] = c - i;
      }
    }
  }
  private fillRaw(F: Table, v: number): void {
    for (let e = 0; e < this.M; e++)
      for (let t = 0; t < this.T; t++) F[e * this.T + t] = this.D(e, t, v);
  }
  private fillSlid(G: Table, F: Table): void {
    const { M, T } = this;
    for (let e = 0; e < M; e++)
      for (let t = 0; t < T; t++) {
        const k = e * T + t;
        if (!this.slValid[k]) {
          G[k] = NaN;
          continue;
        }
        const i = this.slI0[k];
        const w = this.slW[k];
        const a = F[e * T + i];
        G[k] = w < 1e-6 ? a : (1 - w) * a + w * F[e * T + Math.min(i + 1, T - 1)];
      }
  }

  /** F (raw) and G (after the slide) at the listed steps only (and the raw steps they slide from) */
  private fillAt(F: Table, G: Table, v: number, ts: number[]): void {
    const { M, T } = this;
    for (let e = 0; e < M; e++)
      for (const t of ts) {
        const k = e * T + t;
        F[k] = this.D(e, t, v);
        if (!this.slValid[k]) {
          G[k] = NaN;
          continue;
        }
        const i = this.slI0[k];
        const w = this.slW[k];
        const a = this.D(e, i, v);
        G[k] = w < 1e-6 ? a : (1 - w) * a + w * this.D(e, Math.min(i + 1, T - 1), v);
      }
  }

  /** the steps σ reads: scrub = the current step; every other σ = the timeline's steps */
  private neededSteps(): number[] {
    const q = this.in;
    const allScrub = q.sigma === 'scrub' && q.sigmaTF === 'scrub';
    const anyScrub = q.sigma === 'scrub' || q.sigmaTF === 'scrub';
    const out: number[] = [];
    for (let t = 0; t < this.T; t++)
      if (allScrub ? t === q.time : q.timeOn[t] || (anyScrub && t === q.time)) out.push(t);
    return out;
  }

  // ---------------------------------------------------------------- statistics
  /** "modes": the smallest gap between two groups of data values (chain.ts modeGap) */
  private readonly dataGap: number;
  /** "modes" after σ in time first: on the scale σ leaves (a share, time steps, or data values) */
  private gapAfter(s: TimeOp): number {
    if (s === 'frac') return MODE_GAP;
    if (s === 'argmax' || s === 'onset') return MODE_GAP * Math.max(this.T - 1, 1); // this engine's times are steps
    return this.dataGap;
  }
  private memberStat(r: RunOp, v: Float64Array, n: number, gap = this.dataGap): number {
    if (n === 0) return NaN;
    switch (r) {
      case 'iqr':
      case 'mad':
      case 'p10':
      case 'p90':
      case 'modes': {
        // as ops.ts, on a copy (these sort)
        const b = this.sBuf.subarray(0, n);
        b.set(v.subarray(0, n));
        if (r === 'iqr') return iqr(b, n);
        if (r === 'mad') return mad(b, n);
        if (r === 'modes') return modes(b, n, gap);
        return quantile(b, n, r === 'p10' ? 0.1 : 0.9);
      }
      case 'mean': {
        let s = 0;
        for (let i = 0; i < n; i++) s += v[i];
        return s / n;
      }
      case 'std': {
        let s = 0;
        let q = 0;
        for (let i = 0; i < n; i++) {
          s += v[i];
          q += v[i] * v[i];
        }
        const m = s / n;
        return Math.sqrt(Math.max(0, q / n - m * m));
      }
      case 'median': {
        const b = this.sBuf.subarray(0, n);
        b.set(v.subarray(0, n));
        b.sort();
        return n % 2 === 1 ? b[n >> 1] : 0.5 * (b[n / 2 - 1] + b[n / 2]);
      }
      case 'max':
      case 'none': {
        let m = v[0];
        for (let i = 1; i < n; i++) if (v[i] > m) m = v[i];
        return m;
      }
      case 'min': {
        let m = v[0];
        for (let i = 1; i < n; i++) if (v[i] < m) m = v[i];
        return m;
      }
      case 'one':
        return v[0];
      case 'frac': {
        let c = 0;
        for (let i = 0; i < n; i++) if (v[i] > this.in.fracThreshold) c++;
        return c / n;
      }
      default: {
        // slope of the values against p (least squares): e.g. peak time vs p = κ(x)
        let pm = 0;
        let vm = 0;
        for (let i = 0; i < n; i++) {
          pm += this.pBuf[i];
          vm += v[i];
        }
        pm /= n;
        vm /= n;
        let sxy = 0;
        let sxx = 0;
        for (let i = 0; i < n; i++) {
          const dp = this.pBuf[i] - pm;
          sxy += dp * (v[i] - vm);
          sxx += dp * dp;
        }
        return sxx > 0 ? sxy / sxx : NaN;
      }
    }
  }

  // σ over a series: values in vBuf[0..n), their steps in tBuf (no allocation: this runs for every voxel and run)
  private readonly vBuf = new Float64Array(4096);
  private readonly tBuf = new Int32Array(4096);
  private seriesStat(s: TimeOp, n: number): number {
    if (n === 0) return NaN;
    const v = this.vBuf;
    switch (s) {
      case 'mean': {
        let a = 0;
        for (let i = 0; i < n; i++) a += v[i];
        return a / n;
      }
      case 'max':
      case 'none': {
        let m = v[0];
        for (let i = 1; i < n; i++) if (v[i] > m) m = v[i];
        return m;
      }
      case 'min': {
        let m = v[0];
        for (let i = 1; i < n; i++) if (v[i] < m) m = v[i];
        return m;
      }
      case 'std': {
        let a = 0;
        let q = 0;
        for (let i = 0; i < n; i++) {
          a += v[i];
          q += v[i] * v[i];
        }
        const m = a / n;
        return Math.sqrt(Math.max(0, q / n - m * m));
      }
      case 'median': {
        const b = v.subarray(0, n).slice().sort();
        return n % 2 ? b[n >> 1] : 0.5 * (b[n / 2 - 1] + b[n / 2]);
      }
      case 'frac': {
        let c = 0;
        for (let i = 0; i < n; i++) if (v[i] > this.in.fracThreshold) c++;
        return c / n;
      }
      case 'range': {
        let lo = v[0];
        let hi = v[0];
        for (let i = 1; i < n; i++) {
          if (v[i] < lo) lo = v[i];
          if (v[i] > hi) hi = v[i];
        }
        return hi - lo;
      }
      case 'rise': {
        let r = 0;
        for (let i = 1; i < n; i++) if (v[i] - v[i - 1] > r) r = v[i] - v[i - 1];
        return r;
      }
      case 'onset': {
        // the first step above the threshold (a time step, as argmax here); none: no value
        for (let i = 0; i < n; i++) if (v[i] > this.in.fracThreshold) return this.tBuf[i];
        return NaN;
      }
      default: {
        let at = 0;
        for (let i = 1; i < n; i++) if (v[i] > v[at]) at = i;
        return this.tBuf[at];
      }
    }
  }

  /** member-first: ρ over runs at each time (common support), then σ over time (scrub keeps the current time) */
  private memberFirst(G: Table, r: RunOp, s: TimeOp): number {
    const { M, T } = this;
    const q = this.in;
    let k = 0;
    for (let t = 0; t < T; t++) {
      if (s === 'scrub' ? t !== q.time : !q.timeOn[t]) continue;
      let m: number;
      if (r === 'one') m = G[Math.min(M - 1, Math.max(0, q.oneRun)) * T + t];
      else {
        let n = 0;
        let ok = true;
        for (let e = 0; e < M; e++) {
          if (!q.active[e]) continue;
          const x = G[e * T + t];
          if (x !== x) {
            ok = false;
            break;
          }
          this.mBuf[n] = x;
          this.pBuf[n] = this.P[e];
          n++;
        }
        if (!ok || n === 0) continue;
        m = this.memberStat(r, this.mBuf, n);
      }
      if (m !== m) continue;
      if (s === 'scrub') return m;
      this.vBuf[k] = m;
      this.tBuf[k] = t;
      k++;
    }
    return this.seriesStat(s, k);
  }

  /** σ along one run's own valid window */
  private timeStat(G: Table, e: number, s: TimeOp): number {
    const T = this.T;
    if (s === 'scrub') return G[e * T + this.in.time];
    const on = this.in.timeOn;
    let k = 0;
    for (let t = 0; t < T; t++) {
      if (!on[t]) continue;
      const x = G[e * T + t];
      if (x !== x) continue;
      this.vBuf[k] = x;
      this.tBuf[k] = t;
      k++;
    }
    return this.seriesStat(s, k);
  }

  /**
   * One box of the Analytical view in its own order. "One run" is the same in either order (that run's σ), so it reads
   * the box's own run.
   */
  private box(
    G: Table,
    F: Table,
    timeFirstOrder: boolean,
    r: RunOp,
    s: TimeOp,
    run: number,
  ): number {
    if (r === 'one') {
      const e = Math.min(this.M - 1, Math.max(0, run));
      return this.timeStat(timeFirstOrder && this.inert(false, s) ? F : G, e, s);
    }
    return timeFirstOrder
      ? this.timeFirst(this.inert(false, s) ? F : G, r, s)
      : this.memberFirst(G, r, s);
  }
  /** the left box's value ("TF") and the right box's ("MF"), each in its order */
  private leftBox(G: Table, F: Table): number {
    const q = this.in;
    return q.leftMemberFirst
      ? this.box(G, F, false, q.rhoTF, q.sigmaTF, q.oneRunTF)
      : this.timeFirst(this.inert(false, q.sigmaTF) ? F : G, q.rhoTF, q.sigmaTF);
  }
  private rightBox(G: Table, F: Table): number {
    const q = this.in;
    return q.rightTimeFirst
      ? this.box(G, F, true, q.rho, q.sigma, q.oneRun)
      : this.memberFirst(G, q.rho, q.sigma);
  }
  /** the boxes' names (TF / MF) */
  boxNames(): [string, string] {
    const q = this.in;
    return [q.leftMemberFirst ? 'MF' : 'TF', q.rightTimeFirst ? 'TF' : 'MF'];
  }

  /** time-first: σ per run, then ρ over runs (missing if any included run has no value) */
  private timeFirst(G: Table, r: RunOp, s: TimeOp): number {
    if (r === 'one')
      return this.timeStat(G, Math.min(this.M - 1, Math.max(0, this.in.oneRunTF)), s);
    let n = 0;
    for (let e = 0; e < this.M; e++) {
      if (!this.in.active[e]) continue;
      const x = this.timeStat(G, e, s);
      if (Number.isNaN(x)) return NaN;
      this.mBuf[n] = x;
      this.pBuf[n] = this.P[e];
      n++;
    }
    return this.memberStat(r, this.mBuf, n, this.gapAfter(s));
  }

  /** one clear peak in run e (above half its max and above 5 σ̂) */
  private hasOneClearPeak(F: Table, e: number): boolean {
    const T = this.T;
    const k5 = 5 * this.sigmaHat;
    let mx = -Infinity;
    for (let t = 0; t < T; t++) {
      const x = F[e * T + t];
      if (!Number.isNaN(x) && x > mx) mx = x;
    }
    if (mx === -Infinity) return false;
    let peaks = 0;
    for (let t = 1; t + 1 < T; t++) {
      const l = F[e * T + t - 1];
      const c = F[e * T + t];
      const rr = F[e * T + t + 1];
      if (c > l && c >= rr && c > 0.5 * mx && c > k5) peaks++;
    }
    return peaks === 1;
  }

  /** timing quantities are defined only where every included run has exactly one clear peak */
  private ambiguousTable(F: Table): boolean {
    const T = this.T;
    const k5 = 5 * this.sigmaHat;
    let tf = 0;
    let n = 0;
    for (let e = 0; e < this.M; e++) {
      if (!this.in.active[e]) continue;
      let mx = -Infinity;
      for (let t = 0; t < T; t++) {
        const x = F[e * T + t];
        if (!Number.isNaN(x) && x > mx) mx = x;
      }
      if (mx === -Infinity) return true;
      tf += mx;
      n++;
      if (!this.hasOneClearPeak(F, e)) return true;
    }
    return !(n > 0 && tf / n > k5);
  }

  private perVoxelSlope(F: Table, G: Table): { slope: number; peaked: number } {
    let n = 0;
    for (let e = 0; e < this.M; e++) {
      if (!this.in.active[e] || !this.hasOneClearPeak(F, e)) continue;
      const x = this.timeStat(G, e, 'argmax');
      if (Number.isNaN(x)) continue;
      this.mBuf[n] = x;
      this.pBuf[n] = this.P[e];
      n++;
    }
    return {
      slope: n >= MIN_PER_VOXEL_RUNS ? this.memberStat('slope', this.mBuf, n) : NaN,
      peaked: n,
    };
  }

  // ---------------------------------------------------------------- the whole volume
  /** Evaluates the shown composition at every voxel (V, and both routes VMF / VTF). */
  recompute(q: QuestionInputs): void {
    this.in = q;
    const { M, T, N3 } = this;
    if (this.V.length !== N3) {
      this.V = new Float32Array(N3);
      this.VMF = new Float32Array(N3);
      this.VTF = new Float32Array(N3);
      this.ambiguous = new Uint8Array(N3);
    }
    const nRuns = this.activeCount();
    if (nRuns < 1) {
      this.note = 'No run is included: select runs on the run cards.';
      this.V.fill(NaN);
      this.VMF.fill(NaN);
      this.VTF.fill(NaN);
      this.theta = 0;
      this.scaleLo = 0;
      this.scaleHi = 1;
      this.showsAbs = false;
      this.pickMF = this.pickTF = NaN;
      return;
    }
    if (this.note.startsWith('No run') || this.note.startsWith('Only one')) this.note = '';
    if (nRuns < 2)
      this.note =
        'Only one run is included: nothing to compare across runs (spreads are 0, slopes undefined).';
    this.prepareSlide();
    const F: Table = new Float32Array(M * T);
    const G: Table = new Float32Array(M * T);
    const timing = q.sigma === 'argmax' || q.sigmaTF === 'argmax';
    const perVoxel = this.perVoxelMode;
    // only the steps σ reads are filled (with one step shown that is ~50× less work); peak timing needs whole runs
    const ts = this.neededSteps();
    const partial = !timing && !perVoxel && ts.length < T;
    for (let v = 0; v < N3; v++) {
      if (partial) this.fillAt(F, G, v, ts);
      else {
        this.fillRaw(F, v);
        this.fillSlid(G, F);
      }
      let mfAl = this.rightBox(G, F);
      let tf = this.leftBox(G, F);
      let amb = !perVoxel && timing && this.ambiguousTable(F);
      if (perVoxel) {
        const r = this.perVoxelSlope(F, G);
        tf = r.slope;
        mfAl = NaN;
        amb = r.peaked > 0 && Number.isNaN(tf);
      }
      this.ambiguous[v] = amb ? 1 : 0;
      if (amb) mfAl = tf = NaN;
      this.VMF[v] = mfAl;
      this.VTF[v] = tf;
      this.V[v] = q.showGap ? tf - mfAl : q.memberFirst ? mfAl : tf;
    }
    const mf = q.memberFirst;
    const rS = mf || q.showGap ? q.rho : q.rhoTF;
    const sS = mf || q.showGap ? q.sigma : q.sigmaTF;
    const differ = q.rhoTF !== q.rho || q.sigmaTF !== q.sigma;
    this.theta = q.showGap && differ ? 0 : this.thetaFor(rS, sS, mf, q.showGap);
    this.showsAbs = q.showGap || rS === 'slope';
    if ((sS === 'argmax' || sS === 'onset') && rS !== 'std' && rS !== 'slope' && !this.showsAbs) {
      this.scaleLo = 0;
      this.scaleHi = T - 1;
    } else [this.scaleLo, this.scaleHi] = scale(this.V, this.showsAbs);
    this.updatePicked(q);
  }

  /** The parts that depend only on the picked voxel: its MF / TF values, residual energy, per-voxel readout. */
  updatePicked(q: QuestionInputs): void {
    this.in = q;
    this.prepareSlide();
    const [x, y, z] = q.voxel;
    this.fillRaw(this.pickRaw, this.idx(x, y, z));
    this.fillSlid(this.pickAl, this.pickRaw);
    if (this.activeCount() >= 1) {
      this.pickMF = this.rightBox(this.pickAl, this.pickRaw);
      this.pickTF = this.perVoxelMode
        ? this.perVoxelSlope(this.pickRaw, this.pickAl).slope
        : this.leftBox(this.pickAl, this.pickRaw);
    }
    this.updatePerVoxelReadout();
    this.computeResidualEnergy();
  }

  private updatePerVoxelReadout(): void {
    const { M } = this;
    this.pvOutlier = new Array(M).fill(false);
    this.pvUsed = [];
    let pm = 0;
    let tm = 0;
    const tAt: number[] = [];
    for (let e = 0; e < M; e++) {
      if (!this.in.active[e]) continue;
      const x = this.hasOneClearPeak(this.pickRaw, e)
        ? this.timeStat(this.pickAl, e, 'argmax')
        : NaN;
      if (Number.isNaN(x)) {
        this.pvOutlier[e] = true;
        continue;
      }
      this.pvUsed.push(e);
      tAt[e] = x;
      pm += this.P[e];
      tm += x;
    }
    const n = this.pvUsed.length;
    this.pvSlope = NaN;
    this.pvPMean = this.pvTMean = this.pvSxy = this.pvSxx = 0;
    if (n === 0) return;
    pm /= n;
    tm /= n;
    let sxy = 0;
    let sxx = 0;
    for (const e of this.pvUsed) {
      const dp = this.P[e] - pm;
      sxy += dp * (tAt[e] - tm);
      sxx += dp * dp;
    }
    this.pvPMean = pm;
    this.pvTMean = tm;
    this.pvSxy = sxy;
    this.pvSxx = sxx;
    if (n >= MIN_PER_VOXEL_RUNS && sxx > 0) this.pvSlope = sxy / sxx;
  }
  /** a run's peak time at the picked voxel (after the slide) */
  pickPeakTime(e: number): number {
    return this.timeStat(this.pickAl, e, 'argmax');
  }

  // dead band θ: 99.9th percentile of |V| over noise-only tables of the same size (gaps and spreads only)
  private thetaFor(r: RunOp, s: TimeOp, mf: boolean, gap: boolean): number {
    const gapLike = gap || r === 'std';
    if (!gapLike || s === 'argmax' || s === 'scrub' || r === 'slope' || !(this.sigmaHat > 0))
      return 0;
    const n = this.activeCount();
    const key = `${r}|${s}|${mf}|${gap}|${n}|${this.in.fracThreshold}|${this.in.timeOn.join('')}`;
    const hit = this.thetaCache.get(key);
    if (hit !== undefined) return hit;
    const { M, T } = this;
    const N: Table = new Float32Array(M * T);
    const tables = 20000;
    const vals = new Float32Array(tables);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let k = 0; k < tables; k++) {
      for (let i = 0; i < M * T; i++) {
        const u1 = 1 - rnd();
        const u2 = rnd();
        N[i] = this.sigmaHat * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      }
      const a = this.memberFirst(N, r, s);
      const b = this.timeFirst(N, r, s);
      const x = gap ? b - a : mf ? a : b;
      vals[k] = Number.isNaN(x) ? 0 : Math.abs(x);
    }
    vals.sort();
    const pos = 0.999 * (tables - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, tables - 1);
    const th = vals[lo] + (pos - lo) * (vals[hi] - vals[lo]);
    this.thetaCache.set(key, th);
    return th;
  }

  // ---------------------------------------------------------------- alignment estimators
  /** tables used for fitting: the picked voxel, or every voxel within the fit radius whose mean peak clears 5σ */
  private fitTables(): Table[] {
    const { M, T, X, Y, Z } = this;
    const q = this.in;
    const [vx, vy, vz] = q.voxel;
    const r = q.fitRadius;
    const k5 = 5 * this.sigmaHat;
    const list: Table[] = [];
    for (let z = Math.max(0, vz - r); z <= Math.min(Z - 1, vz + r); z++)
      for (let y = Math.max(0, vy - r); y <= Math.min(Y - 1, vy + r); y++)
        for (let x = Math.max(0, vx - r); x <= Math.min(X - 1, vx + r); x++) {
          const dx = x - vx;
          const dy = y - vy;
          const dz = z - vz;
          if (dx * dx + dy * dy + dz * dz > r * r) continue;
          const F: Table = new Float32Array(M * T);
          this.fillRaw(F, this.idx(x, y, z));
          if (r > 0) {
            let s = 0;
            let n = 0;
            for (let e = 0; e < M; e++) {
              if (!q.active[e]) continue;
              let mx = -Infinity;
              for (let t = 0; t < T; t++) mx = Math.max(mx, F[e * T + t]);
              s += mx;
              n++;
            }
            if (!(n > 0 && s / n > k5)) continue;
          }
          list.push(F);
        }
    if (list.length === 0) {
      const F: Table = new Float32Array(M * T);
      this.fillRaw(F, this.idx(vx, vy, vz));
      list.push(F);
    }
    return list;
  }

  private runsWithPeak(tabs: Table[]): boolean[] {
    return this.in.active.map((on, e) => on && tabs.some((F) => this.hasOneClearPeak(F, e)));
  }

  private peakCentroid(tabs: Table[], e: number): number {
    const T = this.T;
    const r = new Float64Array(T);
    let mx = 0;
    for (let t = 0; t < T; t++) {
      let s = 0;
      for (const F of tabs) {
        const x = F[e * T + t];
        if (!Number.isNaN(x)) s += x;
      }
      r[t] = s;
      if (s > mx) mx = s;
    }
    if (mx <= 0) return NaN;
    let sw = 0;
    let st = 0;
    for (let t = 0; t < T; t++)
      if (r[t] >= 0.5 * mx) {
        sw += r[t];
        st += r[t] * t;
      }
    return sw > 0 ? st / sw : NaN;
  }

  /** free offsets δ̂: peak-time start, then cross-correlation against the aligned consensus until stable, centred */
  private freeOffsets(tabs: Table[]): number[] {
    const { M, T } = this;
    const used = this.runsWithPeak(tabs);
    const Nt = tabs.length;
    const L = Nt * T;
    const maxShift = Math.max(T - 1, 1);
    const nS = 2 * REFINE_STEPS + 1;
    let delta = new Array(M).fill(0);
    let pm = 0;
    let np = 0;
    const pk = new Array(M).fill(NaN);
    for (let e = 0; e < M; e++) {
      if (!used[e]) continue;
      pk[e] = this.peakCentroid(tabs, e);
      if (Number.isNaN(pk[e])) {
        used[e] = false;
        continue;
      }
      pm += pk[e];
      np++;
    }
    if (np === 0) return delta;
    pm /= np;
    for (let e = 0; e < M; e++) if (used[e]) delta[e] = pk[e] - pm; // a later run needs a positive δ
    const cons = new Float32Array(L);
    const a = new Float32Array(L);
    const row = new Float32Array(T);
    const scores = new Float64Array(nS);
    for (let it = 0; it < 10; it++) {
      for (let v = 0; v < Nt; v++)
        for (let t = 0; t < T; t++) {
          let s = 0;
          let n = 0;
          for (let e = 0; e < M; e++) {
            if (!used[e]) continue;
            shiftRow(tabs[v], e, delta[e], row, 0, T);
            if (!Number.isNaN(row[t])) {
              s += row[t];
              n++;
            }
          }
          cons[v * T + t] = n > 0 ? s / n : NaN;
        }
      const next = new Array(M).fill(0);
      for (let e = 0; e < M; e++) {
        if (!used[e]) continue;
        const c0 = Math.round(delta[e]);
        for (let k = 0; k < nS; k++) {
          const sh = c0 + k - REFINE_STEPS;
          if (sh < -maxShift || sh > maxShift) {
            scores[k] = -Infinity;
            continue;
          }
          for (let v = 0; v < Nt; v++) shiftRow(tabs[v], e, sh, a, v * T, T);
          scores[k] = ncc(a, cons);
        }
        let best = REFINE_STEPS;
        for (let k = 0; k < nS; k++) if (scores[k] > scores[best]) best = k;
        if (scores[best] === -Infinity) {
          next[e] = delta[e]; // no overlap to compare: keep the peak-time start
          continue;
        }
        let b = c0 + best - REFINE_STEPS;
        if (
          best > 0 &&
          best < nS - 1 &&
          Number.isFinite(scores[best - 1]) &&
          Number.isFinite(scores[best + 1])
        ) {
          const y0 = scores[best - 1];
          const y1 = scores[best];
          const y2 = scores[best + 1];
          const den = y0 - 2 * y1 + y2;
          if (den < 0) b += (0.5 * (y0 - y2)) / den;
        }
        next[e] = b;
      }
      let mean = 0;
      let na = 0;
      for (let e = 0; e < M; e++)
        if (used[e]) {
          mean += next[e];
          na++;
        }
      mean /= Math.max(na, 1);
      let same = true;
      for (let e = 0; e < M; e++) {
        if (!used[e]) {
          next[e] = 0;
          continue;
        }
        next[e] -= mean;
        if (Math.abs(next[e] - delta[e]) > 1e-3) same = false;
      }
      delta = next;
      if (same) break;
    }
    return delta;
  }

  get fitRegionLabel(): string {
    const r = this.in.fitRadius;
    return r === 0 ? 'the picked voxel' : `radius ${r} around the picked voxel`;
  }

  /** κ̂: the timing law δ_e = κ (p_e − p0) fitted to the free offsets over the fit region (null = not enough runs) */
  autoKappa(q: QuestionInputs, kappaRange = 20): { kappa: number; p0: number } | null {
    this.in = q;
    const tabs = this.fitTables();
    const used = this.runsWithPeak(tabs);
    const d = this.freeOffsets(tabs);
    let pm = 0;
    let dm = 0;
    let n = 0;
    for (let e = 0; e < this.M; e++)
      if (used[e]) {
        pm += this.P[e];
        dm += d[e];
        n++;
      }
    if (n < 2) {
      this.note = `κ̂ needs at least 2 runs with a clear peak over ${this.fitRegionLabel}; found ${n}.`;
      return null;
    }
    pm /= n;
    dm /= n;
    let sxy = 0;
    let sxx = 0;
    for (let e = 0; e < this.M; e++)
      if (used[e]) {
        sxy += (this.P[e] - pm) * (d[e] - dm);
        sxx += (this.P[e] - pm) * (this.P[e] - pm);
      }
    const k = sxx > 0 ? sxy / sxx : 0;
    const kappa = Math.max(-kappaRange, Math.min(kappaRange, k));
    const p0 = Math.abs(k) > 1e-6 ? pm - dm / k : pm;
    this.note = `κ̂ = ${kappa.toFixed(2)} steps per unit p (p0 = ${p0.toFixed(2)}), fitted over ${this.fitRegionLabel} using ${n} runs`;
    return { kappa, p0 };
  }

  /** δ̂: a free offset per run (no law), from cross-correlation over the fit region */
  autoDelta(q: QuestionInputs): number[] {
    this.in = q;
    const tabs = this.fitTables();
    const d = this.freeOffsets(tabs);
    const fitted = this.runsWithPeak(tabs).filter(Boolean).length;
    this.note = `free offsets δ̂ fitted over ${this.fitRegionLabel} using ${fitted} runs`;
    return d.map((x) => Math.max(-(this.T - 1), Math.min(this.T - 1, x)));
  }

  /** the time step where the mean of the aligned runs peaks at the picked voxel (−1: no signal) */
  alignedEventTime(q: QuestionInputs): number {
    this.in = q;
    this.prepareSlide();
    const { M, T } = this;
    const [x, y, z] = q.voxel;
    const v = this.idx(x, y, z);
    let best = -1;
    let bv = -Infinity;
    for (let t = 0; t < T; t++) {
      let s = 0;
      let n = 0;
      let na = 0;
      for (let e = 0; e < M; e++) {
        if (!q.active[e]) continue;
        na++;
        const k = e * T + t;
        if (!this.slValid[k]) continue;
        const i = this.slI0[k];
        const w = this.slW[k];
        const a = this.D(e, i, v);
        const xv = w < 1e-6 ? a : (1 - w) * a + w * this.D(e, Math.min(i + 1, T - 1), v);
        if (!Number.isNaN(xv)) {
          s += xv;
          n++;
        }
      }
      if (n * 2 < na || n === 0) continue;
      if (s / n > bv) {
        bv = s / n;
        best = t;
      }
    }
    return bv > 0 ? best : -1;
  }

  /** residual energy E_e over the fit region under the current slides, robust z, flag z > 3 */
  private computeResidualEnergy(): void {
    const { M, T } = this;
    const tabs = this.fitTables();
    this.resVoxels = tabs.length;
    const num = new Float64Array(M);
    const den = new Float64Array(M);
    const G: Table = new Float32Array(M * T);
    const used = this.runsWithPeak(tabs);
    this.resNoSignal = this.in.active.map((on, e) => on && !used[e]);
    for (const F of tabs) {
      this.fillSlid(G, F);
      for (let t = 0; t < T; t++) {
        let s = 0;
        let n = 0;
        let ok = true;
        for (let e = 0; e < M && ok; e++) {
          if (!used[e]) continue;
          const x = G[e * T + t];
          if (Number.isNaN(x)) ok = false;
          else {
            s += x;
            n++;
          }
        }
        if (!ok || n === 0) continue;
        const c = s / n;
        for (let e = 0; e < M; e++) {
          if (!used[e]) continue;
          const d = G[e * T + t] - c;
          num[e] += d * d;
          den[e] += G[e * T + t] * G[e * T + t];
        }
      }
    }
    this.resE = Array.from({ length: M }, (_, e) =>
      used[e] && den[e] > 0 ? num[e] / den[e] : NaN,
    );
    this.resZ = new Array(M).fill(0);
    this.resFlag = new Array(M).fill(false);
    const fin = this.resE.filter((x) => !Number.isNaN(x));
    if (!fin.length) return;
    const med = median(fin);
    const mad = median(fin.map((x) => Math.abs(x - med)));
    for (let e = 0; e < M; e++) {
      this.resZ[e] =
        mad > 0 && !Number.isNaN(this.resE[e]) ? (this.resE[e] - med) / (1.4826 * mad) : 0;
      this.resFlag[e] = this.resZ[e] > 3;
    }
  }

  // ---------------------------------------------------------------- readouts
  formula(): string {
    const q = this.in;
    if (this.perVoxelMode)
      return 'V = slope_p_e argmax_t F, using only the runs with one clear peak at each voxel';
    const rn = (r: RunOp) =>
      r === 'frac' ? `frac>${+q.fracThreshold.toFixed(2)}` : r === 'slope' ? 'slope_p' : r;
    const none = this.alignmentIsNone();
    // each box in its order: member first σ_t ρ_e, time first ρ_e σ_t
    const route = (timeFirst: boolean, r: RunOp, sg: TimeOp) =>
      timeFirst
        ? `${rn(r)}_e ${sg}_t${none || this.inert(false, sg) ? '' : ' A_δ'} F`
        : `${sg}_t ${rn(r)}_e${none ? '' : ' A_δ'} F`;
    const mfS = route(!!q.rightTimeFirst, q.rho, q.sigma);
    const tfS = route(!q.leftMemberFirst, q.rhoTF, q.sigmaTF);
    if (q.showGap) return `Δ = |[${tfS}] − [${mfS}]|`;
    return q.memberFirst ? `V = ${mfS}` : `V = ${tfS}`;
  }
  compositionNotes(): string {
    const q = this.in;
    const s: string[] = [];
    if (this.inert(q.memberFirst, q.sigma) && !this.alignmentIsNone() && !q.showGap)
      s.push(
        'alignment has no effect here (time-first, shift-invariant σ): evaluated on the unaligned table',
      );
    if (q.sigma === 'argmax' && !this.perVoxelMode)
      s.push('timing composition: ambiguous voxels (flat or two peaks) are left out');
    if (q.sigma === 'scrub')
      s.push(`σ = scrub: uses the current time step t${q.time} (time cards)`);
    return s.join('\n');
  }
  scaleText(): string {
    const q = this.in;
    return (
      `${this.showsAbs ? '|value|  ' : ''}${f3(this.scaleLo)}  …  ${f3(this.scaleHi)}      θ = ${+this.theta.toFixed(4)}` +
      ((q.sigma === 'argmax' || q.sigma === 'onset') && !this.showsAbs && q.rho !== 'std'
        ? '   (time steps)'
        : '')
    );
  }
  pickedText(): string {
    const [x, y, z] = this.in.voxel;
    const [a, b] = this.boxNames();
    return `voxel (${x},${y},${z})   ${a} ${f3(this.pickTF)}   ${b} ${f3(this.pickMF)}   |${a} − ${b}| ${f3(Math.abs(this.pickTF - this.pickMF))}`;
  }
  noSignalLine(): { noSignal: string; flagged: string } {
    const ns: string[] = [];
    const fl: string[] = [];
    for (const e of this.byP) {
      if (this.resNoSignal[e]) ns.push(this.names[e]);
      if (this.resFlag[e]) fl.push(this.names[e]);
    }
    return { noSignal: ns.join(', ') || 'none', flagged: fl.join(', ') || 'none' };
  }
  perVoxelReadout(): string[] {
    const [x, y, z] = this.in.voxel;
    const out: string[] = [];
    const names = this.byP.filter((e) => this.pvOutlier[e]).map((e) => this.names[e]);
    out.push(`Outliers at voxel (${x},${y},${z}): ${names.join(', ') || 'none'}`);
    out.push(`Runs used: ${this.pvUsed.length} (runs excluded with the run cards are not listed)`);
    if (this.pvUsed.length < MIN_PER_VOXEL_RUNS || Number.isNaN(this.pvSlope)) {
      out.push(`No slope at this voxel: at least ${MIN_PER_VOXEL_RUNS} runs need one clear peak.`);
      return out;
    }
    out.push(
      this.byP
        .filter((e) => this.pvUsed.includes(e))
        .map(
          (e) =>
            `${this.names[e]} (p ${this.P[e].toFixed(2)}, t ${+this.pickPeakTime(e).toFixed(1)})`,
        )
        .join(', '),
    );
    out.push(`p̄ = ${f3(this.pvPMean)}    t̄ = ${f3(this.pvTMean)}`);
    out.push(
      `κ(x) = Σ(p − p̄)(t − t̄) / Σ(p − p̄)² = ${f3(this.pvSxy)} / ${f3(this.pvSxx)} = ${f3(this.pvSlope)} steps per unit p`,
    );
    return out;
  }
  residualLines(): { text: string; flagged: boolean }[] {
    const out = [
      {
        text: `${this.resVoxels} voxel${this.resVoxels === 1 ? '' : 's'}; red = z > 3`,
        flagged: false,
      },
    ];
    for (const e of this.byP) {
      const p = this.P[e].toFixed(2);
      const z = this.resZ[e] ?? 0;
      out.push({
        text: this.resNoSignal[e]
          ? `${this.names[e]}  p ${p}   no signal here`
          : `${this.names[e]}  p ${p}   E ${f3(this.resE[e])}   z ${z >= 0 ? '+' : '-'}${Math.abs(z).toFixed(1)}` +
            (this.in.active[e] ? '' : '   (excluded)') +
            (this.resFlag[e] ? '   FLAGGED' : ''),
        flagged: !!this.resFlag[e],
      });
    }
    return out;
  }
}

function scale(a: Float32Array, abs: boolean): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < a.length; i++) {
    let x = a[i];
    if (Number.isNaN(x)) continue;
    if (abs) x = Math.abs(x);
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  if (!Number.isFinite(lo)) return [0, 1];
  lo = Math.max(0, lo); // the shader shows values above lo; negatives would be invisible anyway
  if (!(hi > lo)) hi = lo + 1e-3;
  return [lo, hi];
}

function shiftRow(F: Table, e: number, d: number, dst: Float32Array, off: number, T: number): void {
  for (let t = 0; t < T; t++) {
    let s = t + d;
    if (s < -1e-6 || s > T - 1 + 1e-6) {
      dst[off + t] = NaN;
      continue;
    }
    s = Math.min(Math.max(s, 0), T - 1);
    const k = Math.min(Math.floor(s), Math.max(T - 2, 0));
    const w = s - k;
    dst[off + t] =
      w < 1e-6 ? F[e * T + k] : (1 - w) * F[e * T + k] + w * F[e * T + Math.min(k + 1, T - 1)];
  }
}

function ncc(a: Float32Array, b: Float32Array): number {
  let n = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < a.length; i++)
    if (!Number.isNaN(a[i]) && !Number.isNaN(b[i])) {
      ma += a[i];
      mb += b[i];
      n++;
    }
  if (n < 3) return -Infinity;
  ma /= n;
  mb /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(a[i]) || Number.isNaN(b[i])) continue;
    const x = a[i] - ma;
    const y = b[i] - mb;
    sxy += x * y;
    sxx += x * x;
    syy += y * y;
  }
  const d = Math.sqrt(sxx * syy);
  return d > 0 ? sxy / d : -Infinity;
}

function median(a: number[]): number {
  const b = [...a].sort((x, y) => x - y);
  const n = b.length;
  return n % 2 ? b[n >> 1] : 0.5 * (b[n / 2 - 1] + b[n / 2]);
}

const f3 = (x: number) => (Number.isNaN(x) ? '—' : String(+x.toFixed(3)));
