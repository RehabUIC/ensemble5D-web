// readings.ts — what each pair of statistics shows, in words: one sentence for every Over Runs × Over Time pair,
// in either order. Text only (no maths, no page), so the tests can check every pair has its sentence and that the
// claims about the order hold on real numbers.
//
// A sentence completes "Shows …". In it, {run} is the run of "one run" and {now} the time step read by "scrub".
// Beside that sentence (how to read the picture) stand the plain facts: what number each voxel holds (`holds`,
// built from the two operations) and what kind of number the colour scale runs over (`quantity`).
import type { RunOp, TimeOp } from './ops';

export type Order = 'mf' | 'tf';

type RunKey = Exclude<RunOp, 'none'>;
type TimeKey = Exclude<TimeOp, 'none'>;
/** one sentence when the order makes no difference, else [member first, time first] */
type Entry = string | [mf: string, tf: string];

// "none" overlays, which shows the largest value: the same as max
const runKey = (r: RunOp): RunKey => (r === 'none' ? 'max' : r);
const timeKey = (s: TimeOp): TimeKey => (s === 'none' ? 'max' : s);

const READ: Record<TimeKey, Record<RunKey, Entry>> = {
  mean: {
    mean: 'the average value, over all runs and all time',
    max: [
      'where the highest run of each moment is high on average (not always the same run)',
      'where at least one run is high on average',
    ],
    min: [
      'where all runs are high at the same moments, on average',
      'where even the weakest run is high on average',
    ],
    median: [
      'where the typical run at each moment is high on average',
      "where the typical run's own average is high",
    ],
    std: [
      'where runs disagree moment by moment, including disagreement caused by timing',
      'where runs disagree on their average level, with timing differences cancelled out',
    ],
    frac: [
      'how often the value is above h, over all runs and all time',
      'the share of runs whose average over time is above h',
    ],
    slope: 'where the time-averaged value changes with the parameter p',
    iqr: [
      'where the middle half of the runs disagree moment by moment, on average (one odd run cannot inflate it)',
      'where the middle half of the runs disagree on their average level',
    ],
    mad: [
      'where the runs stray from the median run moment by moment, on average',
      'where the runs’ average levels stray from the median run’s (robust to one odd run)',
    ],
    p10: [
      'where even the low end of the runs is high, moment by moment, on average',
      'where even the lowest runs (10th percentile) are high on average',
    ],
    p90: [
      'where the high end of the runs is high, moment by moment, on average',
      'where the highest runs (90th percentile) are high on average',
    ],
    modes: [
      'how many groups the runs form, on average over time',
      'how many groups the runs’ average levels form',
    ],
    one: 'where {run} is high on average',
  },
  max: {
    mean: [
      'where runs are high at the same time, so the mean over runs itself peaks',
      'where runs peak strongly on average, whenever each one peaks',
    ],
    max: 'where any run is high at any time',
    min: [
      'where there is a moment at which every run is high',
      'where every run gets high at some time, not necessarily together',
    ],
    median: [
      'where at least half the runs are high at the same moment',
      'where at least half the runs reach a high peak at some time',
    ],
    std: [
      'where runs disagree most at their worst moment, including timing disagreement',
      'where runs disagree on how strongly they peak, regardless of timing',
    ],
    frac: [
      'the largest share of runs above h at one moment (exceeding together)',
      'the share of runs that exceed h at some time',
    ],
    slope: [
      'where the value rises most steeply with the parameter p at some moment',
      'where the peak strength changes with the parameter p',
    ],
    iqr: [
      'where the middle half of the runs disagree most at some moment, including timing disagreement (one odd run cannot inflate it)',
      'where the middle half of the runs disagree on how strongly they peak, regardless of timing',
    ],
    mad: [
      'where the runs stray furthest from the median run at some moment, including timing disagreement',
      'where the runs disagree on how strongly they peak, regardless of timing (robust to one odd run)',
    ],
    p10: [
      'where there is a moment at which almost all runs (90%) are high together',
      'where almost all runs (90%) reach a high peak at some time',
    ],
    p90: [
      'the plausible worst case at the worst moment: what the top 10% of runs reach together',
      'the plausible worst case: the peak that only the top 10% of runs exceed',
    ],
    modes: [
      'the most groups the runs split into at any moment',
      'how many groups the runs’ own peaks form (2 or more: distinct regimes)',
    ],
    one: 'where {run} peaks high',
  },
  min: {
    mean: [
      'where the mean over runs never drops low',
      "where the runs' own lowest levels are high on average",
    ],
    max: [
      'where at every moment at least one run is high',
      'where at least one run stays high the whole time',
    ],
    min: 'where no run is ever low',
    median: [
      'where the typical run at each moment never drops low',
      'where at least half the runs stay high the whole time',
    ],
    std: [
      'where runs never agree: some disagreement at every time step',
      'where runs disagree on their lowest level',
    ],
    frac: [
      'the share of runs above h that holds at every moment',
      'the share of runs that stay above h the whole time',
    ],
    slope: [
      'where the dependence on the parameter p is at its lowest (most negative) at some moment',
      "where a run's lowest level changes with the parameter p",
    ],
    iqr: [
      'where the middle half of the runs disagree at every moment',
      'where the middle half of the runs disagree on their lowest level',
    ],
    mad: [
      'where the runs stay away from the median run at every moment',
      'where the runs’ lowest levels stray from the median run’s',
    ],
    p10: [
      'where even the low end of the runs never drops low',
      'where almost all runs (90%) stay high the whole time',
    ],
    p90: [
      'where the high end of the runs never drops low',
      'where the top runs (10%) stay high the whole time',
    ],
    modes: [
      'the fewest groups the runs form at any moment',
      'how many groups the runs’ own lowest levels form',
    ],
    one: 'where {run} never drops low',
  },
  median: {
    mean: [
      'where the mean over runs is typically high, ignoring short events',
      "where the runs' typical levels are high on average",
    ],
    max: [
      'where some run is high for at least half the time',
      'where at least one run is high for half of its own timeline',
    ],
    min: [
      'where all runs are high together for at least half the time',
      'where every run is high for at least half the time, not necessarily the same half',
    ],
    median: [
      'where the typical run is high at most times',
      'where most runs are high for most of their own timeline',
    ],
    std: [
      'where runs disagree at most times, not only during a brief event',
      'where runs disagree on their typical (background) level',
    ],
    frac: [
      'the share of runs above h that holds for at least half the time',
      'the share of runs that are above h for more than half the time',
    ],
    slope: [
      'where the value typically changes with the parameter p',
      "where a run's typical level changes with the parameter p",
    ],
    iqr: [
      'where the middle half of the runs typically disagree',
      'where the middle half of the runs disagree on their typical level',
    ],
    mad: [
      'where the runs are typically far from the median run',
      'where the runs’ typical levels stray from the median run’s',
    ],
    p10: [
      'where even the low end of the runs is typically high',
      'where almost all runs (90%) are high for most of their timeline',
    ],
    p90: [
      'where the high end of the runs is typically high',
      'where the top runs (10%) are high for most of their timeline',
    ],
    modes: [
      'how many groups the runs typically form',
      'how many groups the runs’ typical levels form',
    ],
    one: 'where {run} is typically high',
  },
  std: {
    mean: [
      'where runs change over time in step with each other',
      'where runs change over time, in step or not',
    ],
    max: [
      'where the highest value among runs fluctuates over time',
      'where at least one run varies strongly over time',
    ],
    min: [
      'where the level shared by all runs fluctuates over time',
      'where even the steadiest run varies over time',
    ],
    median: [
      'where the typical run at each moment varies over time',
      'where at least half the runs vary strongly over time',
    ],
    std: [
      'where disagreement comes and goes: runs agree at some times and diverge at others',
      'where runs differ in how much they vary: some steady, some active',
    ],
    frac: [
      'where the share of runs above h changes over time',
      'the share of runs whose variability over time exceeds h',
    ],
    slope: [
      'where the dependence on the parameter p changes over time',
      'where variability over time changes with the parameter p',
    ],
    iqr: [
      'where the robust spread among runs comes and goes over time',
      'where the middle half of the runs differ in how much they vary',
    ],
    mad: [
      'where the runs’ distance from the median run changes over time',
      'where the runs differ in how much they vary (robust to one odd run)',
    ],
    p10: [
      'where the low end of the runs fluctuates over time',
      'where even the steadier runs vary over time',
    ],
    p90: [
      'where the high end of the runs fluctuates over time',
      'where the most active runs vary strongly over time',
    ],
    modes: [
      'where the number of groups the runs form changes over time',
      'how many groups the runs’ variabilities form',
    ],
    one: 'where {run} varies over time',
  },
  argmax: {
    mean: ['when the mean over runs peaks', "the average of the runs' own peak times"],
    max: ['when the single highest value of any run occurs', 'when the last run peaks'],
    min: ['when all runs are highest together', 'when the first run peaks'],
    median: ['when the typical run at each moment peaks', 'the typical peak time among runs'],
    std: ['when runs disagree the most', 'how much runs disagree on when the peak comes'],
    frac: [
      'when the most runs are above h at once',
      'the share of runs that peak later than fraction h of the way through the shown steps',
    ],
    slope: [
      'when the value rises most steeply with the parameter p',
      'how the peak time shifts with the parameter p',
    ],
    iqr: [
      'when the middle half of the runs disagree the most',
      'how much the middle half of the runs disagree on when the peak comes',
    ],
    mad: [
      'when the runs stray furthest from the median run',
      'how much the runs disagree on when the peak comes (robust to one odd run)',
    ],
    p10: [
      'when the low end of the runs peaks',
      'an early peak time: 90% of the runs peak after it',
    ],
    p90: [
      'when the high end of the runs peaks',
      'a late peak time: only 10% of the runs peak after it',
    ],
    modes: [
      'when the runs split into the most groups',
      'how many groups the runs’ peak times form (distinct timings)',
    ],
    one: 'when {run} peaks',
  },
  scrub: {
    mean: 'where runs are high on average {now}',
    max: 'where any run is high {now}',
    min: 'where all runs are high {now}',
    median: 'where the typical run is high {now}',
    std: 'where runs disagree {now}',
    frac: 'the share of runs above h {now}',
    slope: 'where the value changes with the parameter p {now}',
    iqr: 'where the middle half of the runs disagree {now}',
    mad: 'where the runs stray from the median run {now}',
    p10: 'where even the low end of the runs is high {now}',
    p90: 'where the high end of the runs is high {now}',
    modes: 'how many groups the runs form {now}',
    one: 'where {run} is high {now}',
  },
  frac: {
    mean: [
      'how much of the time the mean over runs is above h',
      'how much of the time runs spend above h, on average',
    ],
    max: [
      'how much of the time at least one run is above h',
      'the longest time any single run spends above h',
    ],
    min: [
      'how much of the time all runs are above h together',
      'the time above h that every run manages',
    ],
    median: [
      'how much of the time at least half the runs are above h together',
      'how much of the time the typical run spends above h',
    ],
    std: [
      'how much of the time the spread among runs exceeds h',
      'where runs disagree on how long they stay above h',
    ],
    frac: [
      'how much of the time the share of runs above h itself exceeds h',
      'the share of runs that spend more than fraction h of the time above h',
    ],
    slope: [
      'how much of the time the slope against the parameter p exceeds h',
      'where the time spent above h changes with the parameter p',
    ],
    iqr: [
      'how much of the time the robust spread among runs exceeds h',
      'where the middle half of the runs disagree on how long they stay above h',
    ],
    mad: [
      'how much of the time the runs stray from the median run by more than h',
      'where the runs disagree on how long they stay above h (robust to one odd run)',
    ],
    p10: [
      'how much of the time even the low end of the runs is above h',
      'the time above h that almost all runs (90%) manage',
    ],
    p90: [
      'how much of the time the high end of the runs is above h',
      'the time above h that the top runs (10%) reach',
    ],
    modes: [
      'how much of the time the number of groups exceeds h',
      'how many groups the runs’ times above h form',
    ],
    one: 'how much of the time {run} is above h',
  },
  range: {
    mean: [
      'where the mean over runs swings most over time',
      'where runs change a lot over time, on average',
    ],
    max: [
      'where the highest run of each moment swings most over time',
      'where at least one run changes a lot over time',
    ],
    min: [
      'where the level shared by all runs swings over time',
      'where even the steadiest run changes a lot over time',
    ],
    median: [
      'where the typical run of each moment swings over time',
      'where the typical run changes a lot over time',
    ],
    std: [
      'where disagreement among runs comes and goes',
      'where runs differ in how much they change over time',
    ],
    iqr: [
      'where the robust spread among runs comes and goes',
      'where the middle half of the runs differ in how much they change',
    ],
    mad: [
      'where the runs’ distance from the median run comes and goes',
      'where runs differ in how much they change (robust to one odd run)',
    ],
    p10: [
      'where the low end of the runs swings over time',
      'where almost all runs (90%) change a lot over time',
    ],
    p90: [
      'where the high end of the runs swings over time',
      'where the most active runs (top 10%) change a lot over time',
    ],
    modes: [
      'where the number of groups the runs form changes over time',
      'how many groups the runs’ amounts of change form',
    ],
    frac: [
      'where the share of runs above h changes over time',
      'the share of runs whose change over time is above h',
    ],
    slope: [
      'where the dependence on the parameter p changes over time',
      'where the amount of change depends on the parameter p',
    ],
    one: 'where {run} changes a lot over time',
  },
  rise: {
    mean: [
      'where the mean over runs jumps up sharply at some step',
      'where runs jump up sharply, on average (each at its own time)',
    ],
    max: [
      'where the highest run of each moment jumps up sharply',
      'where at least one run jumps up sharply',
    ],
    min: [
      'where the level shared by all runs jumps up sharply',
      'where every run jumps up sharply at some time',
    ],
    median: [
      'where the typical run of each moment jumps up sharply',
      'where the typical run jumps up sharply',
    ],
    std: [
      'where disagreement among runs grows suddenly',
      'where runs differ in how suddenly they rise',
    ],
    iqr: [
      'where the robust spread among runs grows suddenly',
      'where the middle half of the runs differ in how suddenly they rise',
    ],
    mad: [
      'where the runs’ distance from the median run grows suddenly',
      'where runs differ in how suddenly they rise (robust to one odd run)',
    ],
    p10: [
      'where the low end of the runs jumps up sharply',
      'where almost all runs (90%) rise sharply at some time',
    ],
    p90: [
      'where the high end of the runs jumps up sharply',
      'where the fastest-rising runs (top 10%) jump up sharply',
    ],
    modes: [
      'where the number of groups the runs form jumps up',
      'how many groups the runs’ sharpest rises form',
    ],
    frac: [
      'where the share of runs above h jumps up sharply',
      'the share of runs whose sharpest rise is above h',
    ],
    slope: [
      'where the dependence on the parameter p jumps up sharply',
      'where how suddenly a run rises depends on the parameter p',
    ],
    one: 'where {run} jumps up sharply',
  },
  onset: {
    mean: [
      'when the mean over runs first rises above h',
      'the average time the runs first rise above h',
    ],
    max: ['when any run first rises above h', 'when the last run first rises above h'],
    min: ['when all runs are first above h together', 'when the first run rises above h'],
    median: [
      'when at least half the runs are first above h at once',
      'the typical time the runs first rise above h',
    ],
    std: [
      'when the disagreement among runs first exceeds h',
      'how much the runs disagree on when they first rise above h',
    ],
    iqr: [
      'when the robust spread among runs first exceeds h',
      'how much the middle half of the runs disagree on when they first rise above h',
    ],
    mad: [
      'when the runs’ distance from the median run first exceeds h',
      'how much the runs disagree on when they first rise above h (robust to one odd run)',
    ],
    p10: [
      'when the low end of the runs first rises above h',
      'an early onset: 90% of the runs rise above h after it',
    ],
    p90: [
      'when the high end of the runs first rises above h',
      'a late onset: only 10% of the runs rise above h after it',
    ],
    modes: [
      'when the runs first split into more than h groups',
      'how many groups the runs’ onset times form (distinct arrivals)',
    ],
    frac: [
      'when the share of runs above h first exceeds h',
      'the share of runs that first rise above h later than fraction h of the way through',
    ],
    slope: [
      'when the dependence on the parameter p first exceeds h',
      'how the onset time shifts with the parameter p',
    ],
    one: 'when {run} first rises above h',
  },
};

/**
 * The order gap TF − MF of one pair (the same two operations on both routes), where it has a plain meaning.
 * `sign`: +1 = time first is never the smaller one, −1 = member first is never the smaller one.
 */
const GAP: Record<string, { text: string; sign: 1 | -1 }> = {
  'mean|max': {
    text: 'where runs peak at different times, so the mean over runs peaks lower than the runs do',
    sign: 1,
  },
  'min|max': { text: 'where every run gets high, but not at the same moment', sign: 1 },
  'median|max': {
    text: 'where at least half the runs get high, but not at the same moment',
    sign: 1,
  },
  'frac|max': {
    text: 'the share of runs that exceed h at some time, beyond the most that exceed it together',
    sign: 1,
  },
  'max|mean': { text: 'where runs take turns being the highest', sign: -1 },
  'min|mean': { text: 'where runs take turns being the lowest', sign: 1 },
  'mean|min': { text: 'where runs dip at different times', sign: -1 },
  'max|min': {
    text: 'where some run is always high, but no single run stays high throughout',
    sign: -1,
  },
  'mean|std': { text: 'where runs change over time out of step with each other', sign: 1 },
};

/** The sentence of one route, with {run} and {now} still in it. */
export function routeReading(rho: RunOp, sigma: TimeOp, order: Order): string {
  const e = READ[timeKey(sigma)][runKey(rho)];
  return typeof e === 'string' ? e : e[order === 'mf' ? 0 : 1];
}

/** Member first and time first give the same number for this pair (while no slide leaves values missing). */
export function orderFree(rho: RunOp, sigma: TimeOp): boolean {
  return typeof READ[timeKey(sigma)][runKey(rho)] === 'string';
}

/** What TF − MF of this pair shows and which route is never the smaller one; null where it has no plain meaning. */
export function gapReading(rho: RunOp, sigma: TimeOp): { text: string; sign: 1 | -1 } | null {
  return GAP[`${runKey(rho)}|${timeKey(sigma)}`] ?? null;
}

// ---------------------------------------------------------------- one route, as the viewer shows it

export interface RouteSpec {
  rho: RunOp;
  sigma: TimeOp;
  order: Order;
  /** the name of the run of "one run" */
  runName?: string;
}

/** How many runs and time steps take part (one of either makes a statistic over it empty). */
export interface ReadingContext {
  runs: number;
  steps: number;
  /** the only selected run's name, when there is one */
  onlyRun?: string;
  /** the threshold of "frac > h" */
  h?: number;
  /** the time step "scrub" reads */
  time?: number;
}

export interface Reading {
  /** completes "Shows …" */
  text: string;
  /** what number each voxel holds: the operations spelled out, a full sentence ('' when there is nothing) */
  holds: string;
  /** the kind of number the colour scale runs over, e.g. "data value", "share of runs" */
  quantity: string;
  /** what to keep in mind when reading it */
  notes: string[];
}

// ---- the operations spelled out
const STAT_NAME: Record<string, string> = {
  none: 'maximum', // an overlay shows the largest value
  mean: 'mean',
  max: 'maximum',
  min: 'minimum',
  median: 'median',
  std: 'standard deviation',
  iqr: 'interquartile range',
  mad: 'median absolute deviation',
  p10: '10th percentile',
  p90: '90th percentile',
};
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Over Runs applied to x (a noun phrase), in words. */
function runsOf(rho: RunOp, x: string, ctx: ReadingContext, hText: string): string {
  const runs = count(ctx.runs, 'run');
  if (rho === 'frac') return `the share of the ${runs} where ${x} is above ${hText}`;
  if (rho === 'slope') return `the slope of ${x} against the run parameter p, across the ${runs}`;
  if (rho === 'modes') return `the number of groups ${x} forms across the ${runs}`;
  return `the ${STAT_NAME[rho]} of ${x} across the ${runs}`;
}

/** Over Time applied to x (a noun phrase), in words. */
function timeOf(sigma: TimeOp, x: string, ctx: ReadingContext, hText: string): string {
  const steps = count(ctx.steps, 'time step');
  if (sigma === 'frac') return `the share of the ${steps} where ${x} is above ${hText}`;
  if (sigma === 'argmax') return `the time step at which ${x} is largest`;
  if (sigma === 'onset') return `the first time step at which ${x} is above ${hText}`;
  if (sigma === 'range') return `the range (largest − smallest) of ${x} over the ${steps}`;
  if (sigma === 'rise') return `the largest rise of ${x} from one shown time step to the next`;
  return `the ${STAT_NAME[sigma]} of ${x} over the ${steps}`;
}

/** What each voxel holds: the route's two operations in their order ("one run" and "scrub" only pick values). */
function holdsOf(r: RouteSpec, ctx: ReadingContext, run: string, now: string): string {
  const hText = ctx.h === undefined ? 'h' : `h = ${ctx.h.toFixed(2)}`;
  const picksRun = r.rho === 'one';
  const picksTime = r.sigma === 'scrub';
  const x = `its value${picksRun ? ` in ${run}` : ''}${picksTime ? ` ${now}` : ''}`;
  if (picksRun && picksTime) return `Each voxel: ${x}.`;
  if (picksRun) return `Each voxel: ${timeOf(r.sigma, x, ctx, hText)}.`;
  if (picksTime) return `Each voxel: ${runsOf(r.rho, x, ctx, hText)}.`;
  return r.order === 'mf'
    ? `Each voxel: first, at each time step, ${runsOf(r.rho, x, ctx, hText)}; then ${timeOf(r.sigma, 'that per-step result', ctx, hText)}.`
    : `Each voxel: first, for each run, ${timeOf(r.sigma, x, ctx, hText)}; then ${runsOf(r.rho, 'that per-run result', ctx, hText)}.`;
}

/** The kind of number a route ends with: what its colour scale runs over. */
function quantityOf(r: RouteSpec): string {
  const ofRuns =
    r.rho === 'frac'
      ? 'share of runs'
      : r.rho === 'std' || r.rho === 'iqr' || r.rho === 'mad'
        ? 'spread across runs'
        : r.rho === 'slope'
          ? 'slope against p'
          : r.rho === 'modes'
            ? 'groups of runs'
            : null;
  const ofTime =
    r.sigma === 'frac'
      ? 'share of time'
      : r.sigma === 'argmax' || r.sigma === 'onset'
        ? 'time step'
        : r.sigma === 'std'
          ? 'spread over time'
          : r.sigma === 'range'
            ? 'change over time'
            : r.sigma === 'rise'
              ? 'rise per step'
              : null;
  // the last operation names the result, unless it only passes on what the first one made
  const [last, first] = r.order === 'mf' ? [ofTime, ofRuns] : [ofRuns, ofTime];
  return last ?? first ?? 'data value';
}

const PLAIN_RUN: RunOp[] = ['none', 'mean', 'max', 'min', 'median'];
const PLAIN_TIME: TimeOp[] = ['none', 'mean', 'max', 'min', 'median'];

/** the kind of number the threshold h meets where it is not a data value */
function thresholdScale(r: RouteSpec): string | null {
  if (r.order === 'mf' && (r.sigma === 'frac' || r.sigma === 'onset'))
    return r.rho === 'std' || r.rho === 'iqr' || r.rho === 'mad'
      ? 'a spread'
      : r.rho === 'modes'
        ? 'a number of groups'
        : r.rho === 'slope'
          ? 'a slope'
          : r.rho === 'frac'
            ? 'a share'
            : null;
  if (r.order === 'tf' && r.rho === 'frac')
    return r.sigma === 'std' || r.sigma === 'range' || r.sigma === 'rise'
      ? 'a spread'
      : r.sigma === 'argmax' || r.sigma === 'onset'
        ? 'a time'
        : r.sigma === 'frac'
          ? 'a share'
          : null;
  return null;
}

/** The result is a time (argmax), not an intensity. */
export function showsTime(r: RouteSpec): boolean {
  if (r.sigma !== 'argmax' && r.sigma !== 'onset') return false;
  return r.order === 'mf' || !['std', 'slope', 'frac'].includes(r.rho);
}

/** One route's sentence and notes, for the runs and steps that take part. */
export function describeRoute(r: RouteSpec, ctx: ReadingContext): Reading {
  if (ctx.runs === 0)
    return { text: 'nothing: no run is selected', holds: '', quantity: '', notes: [] };
  if (ctx.steps === 0)
    return { text: 'nothing: no time step is shown', holds: '', quantity: '', notes: [] };
  const notes: string[] = [];
  let { rho, sigma } = r;
  let now = 'at the current time step';
  let nowShort = ctx.time === undefined ? now : `at t${ctx.time}`;
  let run = r.runName ? `run ${r.runName}` : 'that run';

  // one time step: a plain statistic over time is that step's value; the others have nothing to work on
  const oneStep = ctx.steps === 1 && sigma !== 'scrub';
  if (oneStep) {
    // (an overlay of one step claims nothing over time: no note)
    if (sigma !== 'none')
      notes.push(
        'Only one time step is shown, so Over Time has nothing to combine: choose All or Range on the timeline.',
      );
    if (PLAIN_TIME.includes(sigma)) {
      sigma = 'scrub';
      now = nowShort = 'at the one time step shown';
    }
  }
  // one run: a plain statistic over runs is that run's value
  const oneRun = ctx.runs === 1 && rho !== 'one';
  if (oneRun) {
    if (rho !== 'none')
      notes.push('Only one run is selected, so Over Runs has nothing to combine.');
    if (PLAIN_RUN.includes(rho)) {
      rho = 'one';
      run = ctx.onlyRun ? `run ${ctx.onlyRun}` : 'the selected run';
    }
  }
  const spec = { ...r, rho, sigma };
  if (showsTime(spec) && !oneStep) notes.push('The colour is a time: low = early, high = late.');
  const scale = thresholdScale(spec);
  if (scale)
    notes.push(
      `Here the threshold h is compared with ${scale}, not a data value: read it only if h makes sense on that scale.`,
    );
  const text = routeReading(rho, sigma, r.order).replace('{run}', run).replace('{now}', now);
  return { text, holds: holdsOf(spec, ctx, run, nowShort), quantity: quantityOf(spec), notes };
}

const sameOp = (a: RunOp | TimeOp, b: RunOp | TimeOp) =>
  (a === 'none' ? 'max' : a) === (b === 'none' ? 'max' : b);

const GAP_HOLDS =
  'Each voxel: the size of the difference between the time-first and the member-first result, |TF − MF|.';
const GAP_QUANTITY = 'size of the difference';

/** The order gap TF − MF of two routes (each with its own operations). */
export function describeGap(
  tf: Omit<RouteSpec, 'order'>,
  mf: Omit<RouteSpec, 'order'>,
  ctx: ReadingContext,
): Reading & { tf: Reading; mf: Reading } {
  const t = describeRoute({ ...tf, order: 'tf' }, ctx);
  const m = describeRoute({ ...mf, order: 'mf' }, ctx);
  const same =
    sameOp(tf.rho, mf.rho) &&
    sameOp(tf.sigma, mf.sigma) &&
    (tf.rho !== 'one' || tf.runName === mf.runName);
  const degenerate = ctx.runs <= 1 || ctx.steps <= 1;
  if (same && (degenerate || orderFree(tf.rho, tf.sigma)))
    return {
      text: 'nothing: here the order makes no difference',
      holds: GAP_HOLDS,
      quantity: GAP_QUANTITY,
      notes: [
        degenerate
          ? 'With one run or one time step, both orders read the same values.'
          : 'For this pair both orders give the same number (apart from steps an alignment slide leaves without a value).',
      ],
      tf: t,
      mf: m,
    };
  const known = same ? gapReading(tf.rho, tf.sigma) : null;
  return {
    text: known ? known.text : 'where the two orders give different results',
    holds: GAP_HOLDS,
    quantity: GAP_QUANTITY,
    notes: same
      ? []
      : ['The two routes use different operations, so this is not a pure order gap.'],
    tf: t,
    mf: m,
  };
}

/**
 * The analytical view's two boxes when they are not time first / member first (TF–TF, MF–MF or MF–TF): the size of
 * the difference |A − B| of the upper box's result (A) and the lower box's (B), each in its own order.
 */
export function describeBoxes(
  a: RouteSpec,
  b: RouteSpec,
  ctx: ReadingContext,
): Reading & { a: Reading; b: Reading } {
  const ra = describeRoute(a, ctx);
  const rb = describeRoute(b, ctx);
  const A = a.order.toUpperCase();
  const B = b.order.toUpperCase();
  const holds = `Each voxel: the size of the difference between the upper box's result and the lower box's, |${A} − ${B}|.`;
  const sameOps =
    sameOp(a.rho, b.rho) &&
    sameOp(a.sigma, b.sigma) &&
    (a.rho !== 'one' || a.runName === b.runName);
  if (sameOps && a.order === b.order)
    return {
      text: 'nothing: both boxes work out the same number',
      holds,
      quantity: GAP_QUANTITY,
      notes: ['Both boxes use the same operations in the same order.'],
      a: ra,
      b: rb,
    };
  return {
    text: 'where the two boxes give different results',
    holds,
    quantity: GAP_QUANTITY,
    notes:
      a.order === b.order
        ? ['Both boxes use the same order, so this compares their operations, not the order.']
        : [
            'The upper box is member first and the lower box time first: the order gap, with the boxes swapped.',
          ],
    a: ra,
    b: rb,
  };
}
