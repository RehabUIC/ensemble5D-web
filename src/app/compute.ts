// compute.ts — turns the settings into volumes to show. Each part is cached by the settings it reads,
// so changing a colour does not recompute the statistics (the Unity viewer's "keys", in one place).
// The routes' statistics on whole volumes are worked out by a back end (the GPU, or CPU threads: backend/): they
// arrive a little later. Until then the last result is shown; `onReady` says when to draw again.
import type { StatsBackend } from '../backend/job';
import { makeEnsemble, type Ensemble } from '../data/ensemble';
import {
  compose,
  type ChainResult,
  type Composed,
  type Route,
  type Selection,
} from '../stats/chain';
import { runUnits, timeUnits, type RunOp, type TimeOp, type Units } from '../stats/ops';
import { Questions, type QuestionInputs } from '../stats/questions';
import { Slide } from '../stats/slide';
import { boxOrders, litRuns, litSteps, questionMode, type ViewState } from './state';

export interface Stage {
  /** the values (X × Y × Z) */
  values: Float32Array;
  /** keys for colouring by run / time (only for composed data) */
  keys?: Float32Array;
  units: Units;
  /** the colour scale's top value (and bottom, 0 when not given) */
  vMax: number;
  vMin?: number;
  /** for argmax: the steps it spans */
  isTime?: boolean;
  /**
   * The value window [From, To] when these are the source values (not windowed): the shader windows each smooth
   * sample, so the cut between voxels stays smooth (as Unity draws windowed data).
   */
  win?: [number, number];
}

export interface Computed {
  ens: Ensemble;
  slide: Slide;
  sel: Selection;
  original: Stage;
  slid: Stage;
  /** normal view: the two cards in their order, and the gap if shown */
  first?: Stage;
  final?: Stage;
  gap?: Stage;
  /** analytical view: both boxes (tf = the left box, mf = the right box, each in its own order) */
  mf?: { first: Stage; final: Stage };
  tf?: { first: Stage; final: Stage };
  /** with the value window on: the original / slid overlays from the source values, for drawing (see Stage.win) */
  originalView?: Stage;
  slidView?: Stage;
}

/** Values in 0..1 of the value window (outside it: 0), as the Unity viewer's window-as-data. */
export function windowData(ens: Ensemble, lo: number, hi: number): Ensemble {
  const out = new Float32Array(ens.data.length);
  const span = Math.max(hi - lo, 1e-9);
  for (let i = 0; i < out.length; i++) {
    const v = (ens.data[i] - lo) / span;
    out[i] = v < 0 || v > 1 ? 0 : v;
  }
  return makeEnsemble({ ...ens.meta, data_min: 0, data_max: 1 }, out);
}

/** The question engine's inputs from the settings (a preset shares its operations between both routes). */
export function questionInputs(
  s: ViewState,
  T: number,
  voxel: [number, number, number],
): QuestionInputs {
  const steps = new Set(litSteps(s, T));
  const preset = !s.analytical;
  return {
    active: s.runSelected,
    timeOn: Array.from({ length: T }, (_, t) => steps.has(t)),
    time: s.time,
    voxel,
    fracThreshold: s.fracH,
    useTheta: s.useTheta,
    rho: preset ? s.qRho : s.mfRho,
    sigma: preset ? s.qSigma : s.mfSigma,
    rhoTF: preset ? s.qRho : s.tfRho,
    sigmaTF: preset ? s.qSigma : s.tfSigma,
    oneRun: s.oneRun,
    oneRunTF: preset ? s.oneRun : s.oneRunTF,
    memberFirst: preset ? s.qMemberFirst : true,
    leftMemberFirst: preset ? false : !s.leftTimeFirst,
    rightTimeFirst: preset ? false : s.rightTimeFirst,
    showGap: preset ? s.qShowGap : true,
    perVoxel: s.question === 7,
    kappa: s.delta.kappa,
    p0: s.delta.p0,
    blend: s.delta.blend,
    extra: s.delta.extra,
    fitRadius: s.fitRadius,
  };
}

/** A value that is worked out elsewhere and arrives later (Computer.later). */
interface Slot<T> {
  /** the last value that arrived, and what it was worked out for */
  value: T | undefined;
  key: string;
  /** what is wanted now, and how to get it (null: it is here, or on its way) */
  want: string;
  make: (() => Promise<T>) | null;
  running: boolean;
  /** a key whose job failed: not tried again */
  failed: string;
}

/** One route's two volumes, as they came from the back end: for which route, and for which settings (`key`). */
interface RouteValues {
  result: ChainResult;
  route: Route;
  key: string;
}

export class Computer {
  private cache = new Map<string, { key: string; value: unknown }>();
  private slots = new Map<string, Slot<unknown>>();
  /** counts the changes of the data itself: results for the data before a change are dropped */
  private epoch = 0;
  private jobs = 0;
  /** the route last shown in each order: shown again while another route's first result is on its way */
  private shownRoute: { mf?: RouteValues; tf?: RouteValues } = {};
  readonly questions: Questions;
  private answerKey = '';
  private pickKey = '';
  constructor(
    private readonly base: Ensemble,
    private readonly backend: StatsBackend,
    /** called when a result has arrived: the page is to be drawn again */
    private readonly onReady: () => void,
  ) {
    this.questions = new Questions(base);
  }

  /** Statistics are being worked out: what is shown is not yet the result for the settings. */
  get busy(): boolean {
    return this.jobs > 0;
  }

  /** The data itself changed (the alignment): forget everything computed from it. */
  reset(): void {
    this.epoch++;
    this.slots.clear();
    this.cache.clear();
    this.answerKey = ''; // the question engine reads the same (changed) array: it recomputes on its next use
    this.pickKey = '';
  }

  /**
   * The answer shown on the big volume in a question (RunTimeGridViewer.FillShownAnswer): V, or with both routes the
   * chosen TF − MF / TF / MF. Values under the dead band θ (hide noise) and under the scale's bottom are not drawn.
   */
  answer(s: ViewState, voxel: [number, number, number]): Stage {
    const q = this.questions;
    const inp = questionInputs(s, this.base.T, voxel);
    const key = JSON.stringify({ ...inp, voxel: 0 });
    if (key !== this.answerKey) {
      this.answerKey = key;
      this.pickKey = JSON.stringify(voxel);
      q.recompute(inp);
    } else if (JSON.stringify(voxel) !== this.pickKey) {
      this.pickKey = JSON.stringify(voxel);
      q.updatePicked(inp);
    }
    return this.memo('answer', [key, s.gapView], () => {
      const n = q.V.length;
      const values = new Float32Array(n);
      let lo = q.scaleLo;
      let hi = q.scaleHi;
      let floor = Math.max(lo, inp.useTheta ? q.theta : 0);
      if (inp.showGap && s.gapView !== 'gap') {
        // one route's own result (the difference's two parts), on its own scale, no dead band
        const tf = s.gapView === 'tf';
        const src = tf ? q.VTF : q.VMF;
        const rr = tf ? inp.rhoTF : inp.rho;
        const ss = tf ? inp.sigmaTF : inp.sigma;
        const abs = rr === 'slope';
        for (let i = 0; i < n; i++) values[i] = abs ? Math.abs(src[i]) : src[i];
        if ((ss === 'argmax' || ss === 'onset') && rr !== 'std' && rr !== 'slope')
          [lo, hi] = [0, this.base.T - 1];
        else [lo, hi] = range(values);
        floor = lo;
      } else for (let i = 0; i < n; i++) values[i] = q.showsAbs ? Math.abs(q.V[i]) : q.V[i];
      for (let i = 0; i < n; i++) if (!(values[i] > floor)) values[i] = 0; // not drawn there: nothing to pick
      return { values, units: 'data' as Units, vMin: lo, vMax: hi };
    });
  }

  private memo<T>(name: string, key: unknown, make: () => T): T {
    const k = JSON.stringify(key);
    const hit = this.cache.get(name);
    if (hit && hit.key === k) return hit.value as T;
    const value = make();
    this.cache.set(name, { key: k, value });
    return value;
  }

  /**
   * A value that takes time (the back end works it out): returns the one for `key` once it is here; until then it
   * asks for it and returns the last one that arrived (undefined: none yet). `onReady` is called when it arrives.
   * While one is on its way only the newest request is kept, so dragging a slider does not queue up work.
   */
  private later<T>(name: string, key: string, make: () => Promise<T>): T | undefined {
    let slot = this.slots.get(name) as Slot<T> | undefined;
    if (!slot) {
      slot = { value: undefined, key: '', want: key, make: null, running: false, failed: '' };
      this.slots.set(name, slot as Slot<unknown>);
    }
    slot.want = key;
    if (slot.value !== undefined && slot.key === key) {
      slot.make = null;
      return slot.value;
    }
    if (slot.failed === key) return slot.value;
    slot.make = make;
    if (!slot.running) this.start(slot);
    return slot.value;
  }

  private start<T>(slot: Slot<T>): void {
    const key = slot.want;
    const make = slot.make!;
    const epoch = this.epoch;
    slot.make = null;
    slot.running = true;
    this.jobs++;
    make()
      .then(
        (value) => {
          if (epoch !== this.epoch) return; // the data changed meanwhile
          // kept, unless the value already here is the wanted one (the request went back to it meanwhile)
          if (key === slot.want || slot.key !== slot.want) {
            slot.value = value;
            slot.key = key;
          }
        },
        (err: unknown) => {
          console.error('[statistics] a job failed:', err);
          slot.failed = key;
        },
      )
      .finally(() => {
        this.jobs--;
        slot.running = false;
        if (epoch === this.epoch && slot.want !== key && slot.make) this.start(slot); // the newest request
        this.onReady();
      });
  }

  run(s: ViewState): Computed {
    const ens = this.memo('ens', [s.windowOn, s.windowLo, s.windowHi], () =>
      s.windowOn ? windowData(this.base, s.windowLo, s.windowHi) : this.base,
    );
    // names the values of `ens` for the back end (which keeps its own copy of them)
    const dataKey = JSON.stringify([this.epoch, s.windowOn ? [s.windowLo, s.windowHi] : null]);
    const slide = this.memo(
      'slide',
      [s.windowOn, s.windowLo, s.windowHi, s.delta],
      () => new Slide(ens, s.delta),
    );
    const sel: Selection = {
      runs: litRuns(s),
      steps: litSteps(s, ens.T),
      tNow: s.time,
      h: s.fracH,
    };
    const dataMax = Math.max(ens.meta.data_max, 1e-6);
    const dataScale = dataMax * s.brightAt;
    const selKey = [s.windowOn, s.windowLo, s.windowHi, sel];
    const composeKey = [...selKey, s.showTrail, s.trailLength, s.trailEndSize, s.colorBy];

    // the values are kept apart from their colour scale, so moving the colour range recomputes nothing
    const originalData = this.memo('originalData', composeKey, () =>
      compose(ens, slide, sel, {
        slid: false,
        trail: s.showTrail,
        trailLength: s.trailLength,
        trailEndSize: s.trailEndSize,
        colorBy: s.colorBy,
      }),
    );
    const original = this.memo('original', [composeKey, dataScale], () =>
      stageOfComposed(originalData, dataScale),
    );
    const slidData = slide.identity
      ? originalData
      : this.memo('slidData', [...composeKey, s.delta], () =>
          compose(ens, slide, sel, {
            slid: true,
            trail: false,
            trailLength: 0,
            trailEndSize: 1,
            colorBy: s.colorBy,
          }),
        );
    const slid = slide.identity
      ? original
      : this.memo('slid', [composeKey, s.delta, dataScale], () =>
          stageOfComposed(slidData, dataScale),
        );
    const out: Computed = { ens, slide, sel, original, slid };
    if (s.windowOn) {
      // the same overlays from the source values: drawn with the window in the shader, smooth between voxels
      const win: [number, number] = [s.windowLo, s.windowHi];
      const rawSlide = this.memo('rawSlide', [s.delta], () => new Slide(this.base, s.delta));
      const source = (name: string, slid: boolean, key: unknown) =>
        this.memo(name, key, () => windowSource(slide, rawSlide, sel, slid, win, this.base.N3));
      if (!s.showTrail) {
        out.originalView = {
          ...original,
          values: source('originalView', false, [...composeKey, win]),
          win,
        };
        out.slidView = slide.identity
          ? out.originalView
          : { ...slid, values: source('slidView', true, [...composeKey, s.delta, win]), win };
      }
    }
    if (!s.showStats && !questionMode(s)) return out;

    // the statistics are kept apart from their colour scales (as the data above)
    const routeKey = (r: Route) => JSON.stringify([this.epoch, ...selKey, s.delta, r]);
    const delta = s.delta;
    const routeOf = (order: 'mf' | 'tf', r: Route) => {
      const id = order + ':' + JSON.stringify([r.rho, r.sigma]);
      const key = routeKey(r);
      const got: RouteValues =
        this.later(id + ':values', key, () =>
          this.backend
            .chain({ ens, dataKey, order, sel, route: r, delta })
            .then((result) => ({ result, route: r, key })),
        ) ??
        this.shownRoute[order] ?? // this route's first result is on its way: the route shown before stays
        this.memo('empty', [ens.N3], () => ({
          result: { first: new Float32Array(ens.N3), final: new Float32Array(ens.N3) },
          route: r,
          key: 'empty',
        }));
      this.shownRoute[order] = got;
      // (the stages are made for the route and settings the values were worked out for, which may be the last ones)
      return this.memo(id, [got.key, s.brightAt], () => ({
        ...chainStages(got.result, got.route, order === 'mf', dataMax, s.brightAt),
        key: got.key,
      }));
    };
    const mfOf = (r: Route) => routeOf('mf', r);
    const tfOf = (r: Route) => routeOf('tf', r);

    if (questionMode(s)) {
      // the Analytical view: each route its own operations; a preset: one pair for both routes
      const mfRoute: Route = s.analytical
        ? { rho: s.mfRho, sigma: s.mfSigma, oneRun: s.oneRun }
        : { rho: s.qRho, sigma: s.qSigma, oneRun: s.oneRun };
      const tfRoute: Route = s.analytical
        ? { rho: s.tfRho, sigma: s.tfSigma, oneRun: s.oneRunTF }
        : { rho: s.qRho, sigma: s.qSigma, oneRun: s.oneRun };
      // each box in its own order: tf = the left box (time first by default), mf = the right box (member first)
      const { leftTF, rightTF } = boxOrders(s);
      const tf = (out.tf = leftTF ? tfOf(tfRoute) : mfOf(tfRoute));
      const mf = (out.mf = rightTF ? tfOf(mfRoute) : mfOf(mfRoute));
      out.gap = this.memo('gap', [tf.key, mf.key, s.brightAt], () =>
        gapStage(tf.final, mf.final, s.brightAt),
      );
      return out;
    }
    const route: Route = { rho: s.overRuns, sigma: s.overTime, oneRun: s.oneRun };
    const chosen = s.timeFirst ? tfOf(route) : mfOf(route);
    out.first = chosen.first;
    out.final = chosen.final;
    if (s.showGap) {
      const other = s.timeFirst ? mfOf(route) : tfOf(route);
      const tf = s.timeFirst ? chosen : other;
      const mf = s.timeFirst ? other : chosen;
      out.gap = this.memo('gap', [tf.key, mf.key, s.brightAt], () =>
        gapStage(tf.final, mf.final, s.brightAt),
      );
    }
    return out;
  }
}

/**
 * The overlay of the shown runs and steps in source values, to be windowed in the shader: per voxel the source value
 * of the frame with the largest windowed value; where no frame is inside the window, the mean of the source values
 * on the side (above To / below From) most frames fall on — so the shader's cut between voxels stays smooth and
 * follows the frames shown (Unity's rawAcc / outRef).
 */
function windowSource(
  winSlide: Slide,
  rawSlide: Slide,
  sel: Selection,
  slid: boolean,
  [lo, hi]: [number, number],
  N3: number,
): Float32Array {
  const out = new Float32Array(N3);
  const read = (sl: Slide, e: number, t: number, v: number) =>
    slid ? sl.get(e, t, v) : sl.raw(e, t, v);
  for (let v = 0; v < N3; v++) {
    let best = 0;
    let src = 0;
    let above = 0;
    let aboveSum = 0;
    let below = 0;
    let belowSum = 0;
    for (const e of sel.runs) {
      for (const t of sel.steps) {
        const w = read(winSlide, e, t, v);
        const r = read(rawSlide, e, t, v);
        if (w > best) {
          best = w;
          src = r;
        }
        if (r > hi) {
          above++;
          aboveSum += r;
        } else if (r < lo) {
          below++;
          belowSum += r;
        }
      }
    }
    out[v] =
      best > 0
        ? src
        : above >= below
          ? above
            ? aboveSum / above
            : hi + 1e-3
          : belowSum / Math.max(below, 1);
  }
  return out;
}

function stageOfComposed(c: Composed, dataScale: number): Stage {
  return { values: c.values, keys: c.keys, units: 'data', vMax: dataScale };
}

function peakOf(a: Float32Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]) > m) m = Math.abs(a[i]);
  return m;
}

/** The colour scale's top for a kind of number, as in the Unity viewer. */
export function scaleFor(
  units: Units,
  values: Float32Array,
  dataMax: number,
  brightAt: number,
  isTime: boolean,
): number {
  if (isTime) return 1; // a peak time: 0..1 across the steps
  if (units === 'share') return brightAt;
  if (units === 'spread') return Math.max(peakOf(values), 1e-6) * brightAt;
  return dataMax * brightAt;
}

function chainStages(
  r: ChainResult,
  route: Route,
  memberFirstOrder: boolean,
  dataMax: number,
  brightAt: number,
): { first: Stage; final: Stage } {
  const rhoOp: RunOp = route.rho;
  const sigmaOp: TimeOp = route.sigma;
  const firstUnits = memberFirstOrder ? runUnits(rhoOp, 'data') : timeUnits(sigmaOp, 'data');
  const finalUnits = memberFirstOrder
    ? timeUnits(sigmaOp, firstUnits)
    : runUnits(rhoOp, firstUnits);
  // a time (argmax, onset) is drawn on a time scale, unless a spread or a slope of times is taken of it
  const isTimeOp = sigmaOp === 'argmax' || sigmaOp === 'onset';
  const spreadOfTimes = ['std', 'iqr', 'mad', 'modes', 'slope'].includes(rhoOp);
  const firstTime = !memberFirstOrder && isTimeOp;
  const finalTime = isTimeOp && (memberFirstOrder || !spreadOfTimes);
  return {
    first: {
      values: r.first,
      units: firstUnits,
      isTime: firstTime,
      vMax: scaleFor(firstUnits, r.first, dataMax, brightAt, firstTime),
    },
    final: {
      values: r.final,
      units: finalUnits,
      isTime: finalTime,
      vMax: scaleFor(finalUnits, r.final, dataMax, brightAt, finalTime),
    },
  };
}

/** The order gap (left − right box), shown as its size |left − right| on its own scale. */
function gapStage(tf: Stage, mf: Stage, brightAt: number): Stage {
  const n = tf.values.length;
  const values = new Float32Array(n);
  for (let i = 0; i < n; i++) values[i] = Math.abs(tf.values[i] - mf.values[i]);
  return { values, units: 'spread', vMax: Math.max(peakOf(values), 1e-6) * brightAt };
}

function range(a: Float32Array): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    if (Number.isNaN(x)) continue;
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  if (!Number.isFinite(lo)) return [0, 1];
  lo = Math.max(0, lo);
  return [lo, hi > lo ? hi : lo + 1e-3];
}
