// ops.ts — the statistics, on plain lists of numbers. No 3D, no page: easy to test.
//
// ρ (rho)  = an operation ACROSS RUNS   (the Over Runs card)
// σ (sigma) = an operation OVER TIME    (the Over Time card)
// Missing values are NaN and are skipped, as in the Unity viewer.

/** Over Runs operations. "none" overlays the runs, which shows the largest value (= max). */
export type RunOp = 'none' | 'mean' | 'max' | 'min' | 'median' | 'std' | 'frac' | 'slope' | 'one';
/** Over Time operations. argmax gives WHEN the peak is (0..1 across the shown steps); scrub = the current step. */
export type TimeOp =
  'none' | 'mean' | 'max' | 'min' | 'median' | 'std' | 'argmax' | 'scrub' | 'frac';

/** The menus, in the order the Unity app shows them. */
export const RUN_MENU: { op: RunOp; label: string }[] = [
  { op: 'none', label: 'none' },
  { op: 'mean', label: 'mean' },
  { op: 'max', label: 'max' },
  { op: 'min', label: 'min' },
  { op: 'median', label: 'median' },
  { op: 'std', label: 'std' },
  { op: 'frac', label: 'frac > h' },
];
/** The analytical view's route cards also offer the slope over p and one run. */
export const RUN_MENU_ANALYTICAL: { op: RunOp; label: string }[] = [
  ...RUN_MENU.filter((m) => m.op !== 'none'),
  { op: 'slope', label: 'slope over p' },
  { op: 'one', label: 'one run' },
];
export const TIME_MENU: { op: TimeOp; label: string }[] = [
  { op: 'none', label: 'none' },
  { op: 'mean', label: 'mean' },
  { op: 'max', label: 'max' },
  { op: 'min', label: 'min' },
  { op: 'median', label: 'median' },
  { op: 'std', label: 'std' },
  { op: 'argmax', label: 'argmax' },
  { op: 'scrub', label: 'scrub' },
  { op: 'frac', label: 'frac > h' },
];

export const runLabel = (op: RunOp): string =>
  [...RUN_MENU, ...RUN_MENU_ANALYTICAL].find((m) => m.op === op)?.label ?? op;
export const timeLabel = (op: TimeOp): string => TIME_MENU.find((m) => m.op === op)?.label ?? op;

/** What kind of number a result is: the data's own units, a spread (std, slope), or a share / time (0..1). */
export type Units = 'data' | 'spread' | 'share';

export function runUnits(op: RunOp, input: Units): Units {
  if (op === 'frac') return 'share';
  if (op === 'std' || op === 'slope') return 'spread';
  return input;
}
export function timeUnits(op: TimeOp, input: Units): Units {
  if (op === 'frac' || op === 'argmax') return 'share';
  if (op === 'std') return 'spread';
  return input;
}

// ---------------------------------------------------------------- small helpers on n values of `v`
// (they read the first n entries, so one scratch array can be reused for every voxel)

export function mean(v: ArrayLike<number>, n: number): number {
  let s = 0;
  for (let k = 0; k < n; k++) s += v[k];
  return s / n;
}
/** population std (÷ n), as in the Unity viewer */
export function std(v: ArrayLike<number>, n: number): number {
  const m = mean(v, n);
  let q = 0;
  for (let k = 0; k < n; k++) q += (v[k] - m) * (v[k] - m);
  return Math.sqrt(q / n);
}
/** median; sorts the first n entries of `v` in place */
export function median(v: number[] | Float64Array, n: number): number {
  for (let k = 1; k < n; k++) {
    const x = v[k];
    let j = k - 1;
    while (j >= 0 && v[j] > x) {
      v[j + 1] = v[j];
      j--;
    }
    v[j + 1] = x;
  }
  return n % 2 === 1 ? v[(n - 1) / 2] : 0.5 * (v[n / 2 - 1] + v[n / 2]);
}
function maxOf(v: ArrayLike<number>, n: number): number {
  let m = v[0];
  for (let k = 1; k < n; k++) if (v[k] > m) m = v[k];
  return m;
}
function minOf(v: ArrayLike<number>, n: number): number {
  let m = v[0];
  for (let k = 1; k < n; k++) if (v[k] < m) m = v[k];
  return m;
}
function fracAbove(v: ArrayLike<number>, n: number, h: number): number {
  let a = 0;
  for (let k = 0; k < n; k++) if (v[k] > h) a++;
  return a / n;
}

// ---------------------------------------------------------------- ρ across runs

export interface RunContext {
  /** threshold for "frac > h" */
  h: number;
  /** the run parameter p of each value (for the slope), same order as the values */
  params?: ArrayLike<number>;
  /** for "one run": which of the values is that run (−1 = not among them) */
  oneIndex?: number;
}

/** ρ of n values (already without missing ones). NaN when there is nothing to combine. */
export function rho(op: RunOp, v: number[] | Float64Array, n: number, ctx: RunContext): number {
  if (n <= 0) return NaN;
  switch (op) {
    case 'none':
    case 'max':
      return maxOf(v, n);
    case 'min':
      return minOf(v, n);
    case 'mean':
      return mean(v, n);
    case 'median':
      return median(v, n);
    case 'std':
      return std(v, n);
    case 'frac':
      return fracAbove(v, n, ctx.h);
    case 'one': {
      const k = ctx.oneIndex ?? -1;
      return k >= 0 && k < n ? v[k] : NaN;
    }
    case 'slope': {
      // least-squares slope of the value against the run parameter p
      const p = ctx.params;
      if (!p || n < 2) return 0;
      let mp = 0;
      let mv = 0;
      for (let k = 0; k < n; k++) {
        mp += p[k];
        mv += v[k];
      }
      mp /= n;
      mv /= n;
      let sxy = 0;
      let sxx = 0;
      for (let k = 0; k < n; k++) {
        sxy += (p[k] - mp) * (v[k] - mv);
        sxx += (p[k] - mp) * (p[k] - mp);
      }
      return sxx > 0 ? sxy / sxx : 0;
    }
  }
}

// ---------------------------------------------------------------- σ over time

export interface TimeContext {
  h: number;
  /** for "scrub": the position of the current step among the values */
  scrubIndex: number;
  /** argmax where nothing peaks: true → 0 (member-first), false → NaN (time-first: the run is left out) */
  noPeakZero: boolean;
}

/**
 * σ of the values over the shown time steps. `v` holds n values, one per shown step (missing = NaN, skipped).
 * Uses `scratch` (length ≥ n) for median.
 */
export function sigma(
  op: TimeOp,
  v: ArrayLike<number>,
  n: number,
  ctx: TimeContext,
  scratch: Float64Array,
): number {
  if (op === 'scrub') return n > 0 ? v[Math.min(Math.max(ctx.scrubIndex, 0), n - 1)] : NaN;
  let cnt = 0;
  let sum = 0;
  let sq = 0;
  let mx = -Infinity;
  let mn = Infinity;
  let arg = 0;
  let above = 0;
  for (let j = 0; j < n; j++) {
    const x = v[j];
    if (Number.isNaN(x)) continue;
    scratch[cnt++] = x;
    sum += x;
    sq += x * x;
    if (x > mx) {
      mx = x;
      arg = j;
    }
    if (x < mn) mn = x;
    if (x > ctx.h) above++;
  }
  if (cnt === 0) return NaN;
  switch (op) {
    case 'none':
    case 'max':
      return mx;
    case 'mean':
      return sum / cnt;
    case 'min':
      return mn;
    case 'median':
      return median(scratch, cnt);
    case 'std':
      return Math.sqrt(Math.max(0, sq / cnt - (sum / cnt) * (sum / cnt)));
    case 'frac':
      return above / cnt;
    case 'argmax':
      // when the peak comes: (position + 1) / steps, so the first step is 1/n and the last is 1
      return mx > 1e-6 ? (arg + 1) / n : ctx.noPeakZero ? 0 : NaN;
  }
}
