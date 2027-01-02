import { describe, expect, it } from 'vitest';
import { makeEnsemble } from '../src/data/ensemble';
import { memberFirst, modeGap, timeFirst, type Route, type Selection } from '../src/stats/chain';
import { iqr, mad, modes, quantile, rho } from '../src/stats/ops';
import { noDelta, Slide } from '../src/stats/slide';

// the worked example: one voxel, 5 runs × 5 steps; A, B, C peak at t1, t2, t3; D is weaker; E is an outlier
const runs = [
  [0, 8, 2, 0, 0], // A
  [0, 2, 8, 2, 0], // B
  [0, 0, 2, 8, 2], // C
  [0, 2, 6, 2, 0], // D
  [0, 2, 20, 2, 0], // E
];
const M = 5;
const T = 5;
const data = new Float32Array(M * T);
runs.forEach((r, e) => r.forEach((x, t) => (data[e * T + t] = x)));
const ens = makeEnsemble(
  { M, T, X: 1, Y: 1, Z: 1, data_min: 0, data_max: 20, data_file: '' },
  data,
);
const slide = new Slide(ens, noDelta(M, ens.params));
const sel: Selection = { runs: [0, 1, 2, 3, 4], steps: [0, 1, 2, 3, 4], tNow: 2, h: 0.5 };
const both = (rhoOp: Route['rho']) => {
  const r: Route = { rho: rhoOp, sigma: 'max', oneRun: 0 };
  return {
    mf: memberFirst(ens, slide, sel, r).final[0],
    tf: timeFirst(ens, slide, sel, r).final[0],
  };
};

describe('robust spreads and percentiles over runs', () => {
  it('on plain lists', () => {
    const v = () => Float64Array.from([3, 4, 5, 5, 20]);
    expect(iqr(v(), 5)).toBeCloseTo(1, 12);
    expect(mad(v(), 5)).toBeCloseTo(1, 12);
    expect(quantile(v(), 5, 0.5)).toBe(5);
    expect(quantile(v(), 5, 0.9)).toBeCloseTo(14, 12); // between 5 and 20, as numpy
    expect(quantile(v(), 5, 0.1)).toBeCloseTo(3.4, 12);
  });
  it('IQR and MAD: time first 0 (the runs agree on how strongly they peak), member first > 0 (timing)', () => {
    expect(both('iqr')).toEqual({ mf: 6, tf: 0 });
    expect(both('mad')).toEqual({ mf: 4, tf: 0 });
    // the std mixes the timing with the outlier E
    const s = both('std');
    expect(s.mf).toBeGreaterThan(0);
    expect(s.tf).toBeGreaterThan(0);
  });
  it('P10 and P90 (the numbers of the worked example)', () => {
    const p90 = both('p90');
    expect(p90.mf).toBeCloseTo(15.2, 5);
    expect(p90.tf).toBeCloseTo(15.2, 5);
    const p10 = both('p10');
    expect(p10.mf).toBeCloseTo(2, 5);
    expect(p10.tf).toBeCloseTo(6.8, 5);
  });
});

describe('modes: how many groups the runs form', () => {
  it('a gap wider than the mode gap starts a new group', () => {
    expect(modes(Float64Array.from([6, 8, 8, 8, 20]), 5, 2)).toBe(2);
    expect(modes(Float64Array.from([5, 5, 5, 6]), 4, 2)).toBe(1);
    expect(modes(Float64Array.from([2, 2, 6, 8, 20]), 5, 2)).toBe(3);
  });
  it('the gap is a tenth of the data range, or of 0..1 after frac / argmax', () => {
    expect(modeGap(ens, 'mf', 'max')).toBeCloseTo(2, 12);
    expect(modeGap(ens, 'tf', 'max')).toBeCloseTo(2, 12);
    expect(modeGap(ens, 'tf', 'argmax')).toBeCloseTo(0.1, 12);
  });
  it('the runs’ peaks form two groups (E apart); the most groups at one moment is three', () => {
    expect(both('modes')).toEqual({ mf: 3, tf: 2 });
  });
  it('one value is one group', () => {
    expect(rho('modes', Float64Array.from([4]), 1, { h: 0, gap: 1 })).toBe(1);
  });
});
