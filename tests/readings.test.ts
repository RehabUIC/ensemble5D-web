import { describe, expect, it } from 'vitest';
import { makeEnsemble } from '../src/data/ensemble';
import { memberFirst, timeFirst, type Route, type Selection } from '../src/stats/chain';
import {
  RUN_MENU,
  RUN_MENU_ANALYTICAL,
  TIME_MENU,
  type RunOp,
  type TimeOp,
} from '../src/stats/ops';
import {
  describeGap,
  describeRoute,
  gapReading,
  orderFree,
  routeReading,
  type Order,
} from '../src/stats/readings';
import { noDelta, Slide } from '../src/stats/slide';

const RUN_OPS = [...new Set([...RUN_MENU, ...RUN_MENU_ANALYTICAL].map((m) => m.op))];
const TIME_OPS = TIME_MENU.map((m) => m.op);
const ORDERS: Order[] = ['mf', 'tf'];

// 5 runs × 7 steps × 60 voxels of random values in 0..1 (the same every time)
const M = 5;
const T = 7;
const N = 60;
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const data = Float32Array.from({ length: M * T * N }, rnd);
const ens = makeEnsemble({ M, T, X: N, Y: 1, Z: 1, data_min: 0, data_max: 1, data_file: '' }, data);
const slide = new Slide(ens, noDelta(M, ens.params));
const sel: Selection = {
  runs: [0, 1, 2, 3, 4],
  steps: [0, 1, 2, 3, 4, 5, 6],
  tNow: 3,
  h: 0.5,
};
const both = (rho: RunOp, sigma: TimeOp) => {
  const r: Route = { rho, sigma, oneRun: 2 };
  return { mf: memberFirst(ens, slide, sel, r).final, tf: timeFirst(ens, slide, sel, r).final };
};
const largestGap = (rho: RunOp, sigma: TimeOp) => {
  const { mf, tf } = both(rho, sigma);
  return Math.max(...Array.from(mf, (x, v) => Math.abs(tf[v] - x)));
};

describe('the readings of the statistics', () => {
  it('every pair has a sentence in both orders', () => {
    for (const rho of RUN_OPS)
      for (const sigma of TIME_OPS)
        for (const order of ORDERS) {
          expect(routeReading(rho, sigma, order).length, `${rho}/${sigma}`).toBeGreaterThan(10);
          const d = describeRoute({ rho, sigma, order, runName: 'm03' }, { runs: 5, steps: 7 });
          expect(d.text, `${rho}/${sigma}`).not.toMatch(/[{}]/);
        }
  });

  it('where one sentence serves both orders, both orders give the same numbers', () => {
    for (const rho of RUN_OPS)
      for (const sigma of TIME_OPS)
        if (orderFree(rho, sigma))
          expect(largestGap(rho, sigma), `${rho}/${sigma}`).toBeLessThan(1e-5);
  });

  it('where the two orders have their own sentences, they do differ', () => {
    for (const rho of RUN_OPS)
      for (const sigma of TIME_OPS)
        if (!orderFree(rho, sigma))
          expect(largestGap(rho, sigma), `${rho}/${sigma}`).toBeGreaterThan(1e-4);
  });

  it('the named gaps have the sign they claim at every voxel', () => {
    let named = 0;
    for (const rho of RUN_OPS)
      for (const sigma of TIME_OPS) {
        const g = gapReading(rho, sigma);
        if (!g) continue;
        named++;
        expect(orderFree(rho, sigma), `${rho}/${sigma}`).toBe(false);
        const { mf, tf } = both(rho, sigma);
        for (let v = 0; v < N; v++)
          expect(g.sign * (tf[v] - mf[v]), `${rho}/${sigma} voxel ${v}`).toBeGreaterThan(-1e-6);
      }
    expect(named).toBeGreaterThan(8);
  });

  it('none reads as max', () => {
    expect(routeReading('none', 'none', 'mf')).toBe(routeReading('max', 'max', 'tf'));
    expect(routeReading('none', 'mean', 'tf')).toBe(routeReading('max', 'mean', 'tf'));
  });

  it('one time step or one run: the sentence says so', () => {
    const step = describeRoute({ rho: 'mean', sigma: 'max', order: 'mf' }, { runs: 5, steps: 1 });
    expect(step.text).toBe('where runs are high on average at the one time step shown');
    expect(step.notes.join(' ')).toMatch(/one time step/);
    const run = describeRoute(
      { rho: 'mean', sigma: 'max', order: 'tf' },
      { runs: 1, steps: 7, onlyRun: 'm04' },
    );
    expect(run.text).toBe('where run m04 peaks high');
    expect(run.notes.join(' ')).toMatch(/one run/);
    expect(
      describeRoute({ rho: 'mean', sigma: 'max', order: 'mf' }, { runs: 0, steps: 7 }).text,
    ).toMatch(/no run/);
  });

  it('notes a threshold used on another scale, and a result that is a time', () => {
    const ctx = { runs: 5, steps: 7 };
    const notes = (rho: RunOp, sigma: TimeOp, order: Order) =>
      describeRoute({ rho, sigma, order }, ctx).notes.join(' ');
    expect(notes('std', 'frac', 'mf')).toMatch(/a spread/);
    expect(notes('std', 'frac', 'tf')).not.toMatch(/threshold/);
    expect(notes('frac', 'argmax', 'tf')).toMatch(/a time, not a data value/);
    expect(notes('frac', 'max', 'mf')).not.toMatch(/threshold/);
    expect(notes('mean', 'argmax', 'tf')).toMatch(/colour is a time/);
    expect(notes('std', 'argmax', 'tf')).not.toMatch(/colour is a time/);
    expect(notes('std', 'argmax', 'mf')).toMatch(/colour is a time/);
  });

  it('the gap: named, empty, or between two different routes', () => {
    const ctx = { runs: 5, steps: 7 };
    const pair = (rho: RunOp, sigma: TimeOp) => ({ rho, sigma });
    expect(describeGap(pair('mean', 'max'), pair('mean', 'max'), ctx).text).toMatch(
      /peak at different times/,
    );
    expect(describeGap(pair('mean', 'mean'), pair('mean', 'mean'), ctx).text).toMatch(
      /makes no difference/,
    );
    expect(describeGap(pair('none', 'max'), pair('max', 'none'), ctx).text).toMatch(
      /makes no difference/,
    );
    const mixed = describeGap(pair('mean', 'max'), pair('std', 'max'), ctx);
    expect(mixed.text).toMatch(/different results/);
    expect(mixed.notes.join(' ')).toMatch(/different operations/);
    expect(
      describeGap(pair('mean', 'max'), pair('mean', 'max'), { runs: 5, steps: 1 }).text,
    ).toMatch(/makes no difference/);
  });
});
