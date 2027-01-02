// ops.ts — the statistics, on plain lists of numbers. No 3D, no page: easy to test.
//
// ρ (rho)  = an operation ACROSS RUNS   (the Over Runs card)
// σ (sigma) = an operation OVER TIME    (the Over Time card)
// Missing values are NaN and are skipped, as in the Unity viewer.

/**
 * Over Runs operations. "none" overlays the runs, which shows the largest value (= max).
 * iqr, mad: spreads that one odd run cannot inflate; p10, p90: the low and high end of the runs (the best and worst
 * plausible case); modes: how many groups the runs' values form (2 or more: a mean of them stands for no run).
 */
export type RunOp =
  | 'none'
  | 'mean'
  | 'max'
  | 'min'
  | 'median'
  | 'std'
  | 'iqr'
  | 'mad'
  | 'p10'
  | 'p90'
  | 'modes'
  | 'frac'
  | 'slope'
  | 'one';
/**
 * Over Time operations. argmax gives WHEN the peak is (0..1 across the shown steps); scrub = the current step.
 * onset: WHEN the value first rises above h (0..1, as argmax); range: how much it changes (max − min); rise: how
 * sudden it is (the largest increase from one shown step to the next).
 */
export type TimeOp =
  | 'none'
  | 'mean'
  | 'max'
  | 'min'
  | 'median'
  | 'std'
  | 'range'
  | 'rise'
  | 'argmax'
  | 'onset'
  | 'scrub'
  | 'frac';

/** The menus, in the order the Unity app shows them. */
export const RUN_MENU: { op: RunOp; label: string }[] = [
  { op: 'none', label: 'none' },
  { op: 'mean', label: 'mean' },
  { op: 'max', label: 'max' },
  { op: 'min', label: 'min' },
  { op: 'median', label: 'median' },
  { op: 'std', label: 'std' },
  { op: 'iqr', label: 'IQR' },
  { op: 'mad', label: 'MAD' },
  { op: 'p10', label: 'P10' },
  { op: 'p90', label: 'P90' },
  { op: 'modes', label: 'modes' },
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
  { op: 'range', label: 'range' },
  { op: 'rise', label: 'max rise' },
  { op: 'argmax', label: 'argmax' },
  { op: 'onset', label: 'onset > h' },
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
  if (op === 'std' || op === 'slope' || op === 'iqr' || op === 'mad' || op === 'modes')
    return 'spread';
  return input;
}
export function timeUnits(op: TimeOp, input: Units): Units {
  if (op === 'frac' || op === 'argmax' || op === 'onset') return 'share';
  if (op === 'std' || op === 'range' || op === 'rise') return 'spread';
  return input;
}

// ---------------------------------------------------------------- ties
// Which step is the peak (argmax) and whether a value is above the threshold (frac > h) are yes / no questions.
// Where two candidates are equal — two steps of a plateau, a value on the threshold; common in 8-bit data — the
// last digit of the arithmetic would decide, and that digit is not the same on every computer (64-bit numbers on
// the CPU, 32-bit on the GPU). So numbers this close count as equal: the earlier step stays the peak, a value
// on the threshold is not above it. The same rule is in the GPU's shader (backend/chainShader.ts).

/** relative difference under which two numbers count as equal */
export const TIE = 1e-5;
/** x is above y by more than a tie */
export const above = (x: number, y: number): boolean =>
  x > y && x - y > TIE * Math.max(Math.abs(x), Math.abs(y));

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
/** sorts the first n entries of `v` in place */
function sortN(v: number[] | Float64Array, n: number): void {
  for (let k = 1; k < n; k++) {
    const x = v[k];
    let j = k - 1;
    while (j >= 0 && v[j] > x) {
      v[j + 1] = v[j];
      j--;
    }
    v[j + 1] = x;
  }
}
/** the q-quantile (0..1) of the first n entries of a sorted `v`, between the two nearest values (as numpy) */
function quantileSorted(v: ArrayLike<number>, n: number, q: number): number {
  const at = (n - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.min(lo + 1, n - 1);
  return v[lo] + (at - lo) * (v[hi] - v[lo]);
}
/** the q-quantile of the first n entries of `v` (sorts them in place) */
export function quantile(v: number[] | Float64Array, n: number, q: number): number {
  sortN(v, n);
  return quantileSorted(v, n, q);
}
/** interquartile range: the spread of the middle half (sorts in place) */
export function iqr(v: number[] | Float64Array, n: number): number {
  sortN(v, n);
  return quantileSorted(v, n, 0.75) - quantileSorted(v, n, 0.25);
}
/** median absolute deviation: the median distance from the median (overwrites the first n entries) */
export function mad(v: number[] | Float64Array, n: number): number {
  const m = median(v, n);
  for (let k = 0; k < n; k++) v[k] = Math.abs(v[k] - m);
  return median(v, n);
}
/**
 * How many groups the values form: sorted, a gap wider than `gap` starts a new group (sorts in place).
 * 1 = one group; 2 or more = the values split, so their mean lies where few or none of them are.
 */
export function modes(v: number[] | Float64Array, n: number, gap: number): number {
  sortN(v, n);
  let groups = 1;
  for (let k = 1; k < n; k++) if (v[k] - v[k - 1] > gap) groups++;
  return groups;
}
function fracAbove(v: ArrayLike<number>, n: number, h: number): number {
  let a = 0;
  for (let k = 0; k < n; k++) if (above(v[k], h)) a++;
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
  /** for "modes": the smallest gap between two groups (see chain.ts modeGap) */
  gap?: number;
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
    case 'iqr':
      return iqr(v, n);
    case 'mad':
      return mad(v, n);
    case 'p10':
      return quantile(v, n, 0.1);
    case 'p90':
      return quantile(v, n, 0.9);
    case 'modes':
      return modes(v, n, ctx.gap ?? 0);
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
  let peak = 0; // the value at the peak's step: a later step takes the peak only when it is above it (see ties)
  let arg = 0;
  let over = 0;
  let first = -1; // onset: the first step above h
  let prev = NaN; // rise: the value at the last step that has one
  let rise = 0;
  for (let j = 0; j < n; j++) {
    const x = v[j];
    if (Number.isNaN(x)) continue;
    if (cnt === 0 || above(x, peak)) {
      peak = x;
      arg = j;
    }
    if (first < 0 && above(x, ctx.h)) first = j;
    if (prev === prev && x - prev > rise) rise = x - prev;
    prev = x;
    scratch[cnt++] = x;
    sum += x;
    sq += x * x;
    if (x > mx) mx = x;
    if (x < mn) mn = x;
    if (above(x, ctx.h)) over++;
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
      return over / cnt;
    case 'argmax':
      // when the peak comes: (position + 1) / steps, so the first step is 1/n and the last is 1
      return mx > 1e-6 ? (arg + 1) / n : ctx.noPeakZero ? 0 : NaN;
    case 'onset':
      // when the value first rises above h, as argmax: (position + 1) / steps; never: as argmax with no peak
      return first >= 0 ? (first + 1) / n : ctx.noPeakZero ? 0 : NaN;
    case 'range':
      return mx - mn;
    case 'rise':
      return rise;
  }
}
