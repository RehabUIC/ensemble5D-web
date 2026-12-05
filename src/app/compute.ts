// compute.ts — turns the settings into volumes to show. Each part is cached by the settings it reads,
// so changing a colour does not recompute the statistics (the Unity viewer's "keys", in one place).
import { makeEnsemble, type Ensemble } from '../data/ensemble';
import {
  compose,
  memberFirst,
  timeFirst,
  type ChainResult,
  type Composed,
  type Route,
  type Selection,
} from '../stats/chain';
import { runUnits, timeUnits, type RunOp, type TimeOp, type Units } from '../stats/ops';
import { Slide } from '../stats/slide';
import { litRuns, litSteps, type ViewState } from './state';

export interface Stage {
  /** the values (X × Y × Z) */
  values: Float32Array;
  /** keys for colouring by run / time (only for composed data) */
  keys?: Float32Array;
  units: Units;
  /** the colour scale's top value */
  vMax: number;
  /** for argmax: the steps it spans */
  isTime?: boolean;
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
  /** analytical view: both routes */
  mf?: { first: Stage; final: Stage };
  tf?: { first: Stage; final: Stage };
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

export class Computer {
  private cache = new Map<string, { key: string; value: unknown }>();
  constructor(private readonly base: Ensemble) {}

  private memo<T>(name: string, key: unknown, make: () => T): T {
    const k = JSON.stringify(key);
    const hit = this.cache.get(name);
    if (hit && hit.key === k) return hit.value as T;
    const value = make();
    this.cache.set(name, { key: k, value });
    return value;
  }

  run(s: ViewState): Computed {
    const ens = this.memo('ens', [s.windowOn, s.windowLo, s.windowHi], () =>
      s.windowOn ? windowData(this.base, s.windowLo, s.windowHi) : this.base,
    );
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

    const original = this.memo('original', composeKey, () =>
      stageOfComposed(
        compose(ens, slide, sel, {
          slid: false,
          trail: s.showTrail,
          trailLength: s.trailLength,
          trailEndSize: s.trailEndSize,
          colorBy: s.colorBy,
        }),
        dataScale,
      ),
    );
    const slid = slide.identity
      ? original
      : this.memo('slid', [...composeKey, s.delta], () =>
          stageOfComposed(
            compose(ens, slide, sel, {
              slid: true,
              trail: false,
              trailLength: 0,
              trailEndSize: 1,
              colorBy: s.colorBy,
            }),
            dataScale,
          ),
        );
    const out: Computed = { ens, slide, sel, original, slid };
    if (!s.showStats && !s.analytical) return out;

    const routeKey = (r: Route) => [...selKey, s.delta, r, s.brightAt];
    const mfOf = (r: Route) =>
      this.memo('mf:' + JSON.stringify([r.rho, r.sigma]), routeKey(r), () =>
        chainStages(memberFirst(ens, slide, sel, r), r, true, dataMax, s.brightAt),
      );
    const tfOf = (r: Route) =>
      this.memo('tf:' + JSON.stringify([r.rho, r.sigma]), routeKey(r), () =>
        chainStages(timeFirst(ens, slide, sel, r), r, false, dataMax, s.brightAt),
      );

    if (s.analytical) {
      const mfRoute: Route = { rho: s.mfRho, sigma: s.mfSigma, oneRun: s.oneRun };
      const tfRoute: Route = { rho: s.tfRho, sigma: s.tfSigma, oneRun: s.oneRunTF };
      out.mf = mfOf(mfRoute);
      out.tf = tfOf(tfRoute);
      out.gap = gapStage(out.tf.final, out.mf.final, s.brightAt);
      return out;
    }
    const route: Route = { rho: s.overRuns, sigma: s.overTime, oneRun: s.oneRun };
    const chosen = s.timeFirst ? tfOf(route) : mfOf(route);
    out.first = chosen.first;
    out.final = chosen.final;
    if (s.showGap) {
      const other = s.timeFirst ? mfOf(route) : tfOf(route);
      const tf = s.timeFirst ? chosen.final : other.final;
      const mf = s.timeFirst ? other.final : chosen.final;
      out.gap = gapStage(tf, mf, s.brightAt);
    }
    return out;
  }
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
  const firstTime = !memberFirstOrder && sigmaOp === 'argmax';
  const finalTime = sigmaOp === 'argmax' && (memberFirstOrder || rhoOp !== 'std');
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

/** TF − MF, shown as its size |TF − MF| on its own scale. */
function gapStage(tf: Stage, mf: Stage, brightAt: number): Stage {
  const n = tf.values.length;
  const values = new Float32Array(n);
  for (let i = 0; i < n; i++) values[i] = Math.abs(tf.values[i] - mf.values[i]);
  return { values, units: 'spread', vMax: Math.max(peakOf(values), 1e-6) * brightAt };
}
