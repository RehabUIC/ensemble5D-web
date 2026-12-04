import { describe, expect, it } from 'vitest';
import { makeEnsemble } from '../src/data/ensemble';
import { memberFirst, timeFirst, voxelTable, type Route, type Selection } from '../src/stats/chain';
import { RUN_MENU, TIME_MENU } from '../src/stats/ops';
import { autoDelta, noDelta, Slide } from '../src/stats/slide';

// 3 runs × 6 steps × 2 voxels; voxel 0 = three runs peaking at different times
const runsV0 = [
  [0.1, 0.9, 0.45, 0.2, 0.1, 0.05],
  [0.1, 0.25, 0.5, 0.85, 0.35, 0.1],
  [0.05, 0.1, 0.2, 0.4, 0.65, 0.95],
];
const M = 3;
const T = 6;
const data = new Float32Array(M * T * 2);
for (let e = 0; e < M; e++)
  for (let t = 0; t < T; t++) {
    data[(e * T + t) * 2 + 0] = runsV0[e][t];
    data[(e * T + t) * 2 + 1] = 0.3; // voxel 1: flat, all runs equal
  }
const ens = makeEnsemble({ M, T, X: 2, Y: 1, Z: 1, data_min: 0, data_max: 1, data_file: '' }, data);
const slide = new Slide(ens, noDelta(M, ens.params));
const sel: Selection = { runs: [0, 1, 2], steps: [0, 1, 2, 3, 4, 5], tNow: 2, h: 0.5 };
const route = (rho: Route['rho'], sigma: Route['sigma']): Route => ({ rho, sigma, oneRun: 0 });

describe('member first vs time first', () => {
  it('mean, max: TF is the average peak, MF the peak of the mean curve, gap > 0', () => {
    const r = route('mean', 'max');
    const mf = memberFirst(ens, slide, sel, r).final[0];
    const tf = timeFirst(ens, slide, sel, r).final[0];
    expect(tf).toBeCloseTo((0.9 + 0.85 + 0.95) / 3, 5);
    expect(tf - mf).toBeGreaterThan(0);
  });
  it('mean, mean never has a gap', () => {
    const r = route('mean', 'mean');
    expect(timeFirst(ens, slide, sel, r).final[0]).toBeCloseTo(
      memberFirst(ens, slide, sel, r).final[0],
      5,
    );
  });
  it('the core table gives the same numbers as the volumes, for every menu pair', () => {
    for (const ro of RUN_MENU)
      for (const so of TIME_MENU) {
        const r = route(ro.op, so.op);
        const t = voxelTable(ens, slide, sel, r, 0);
        const mf = memberFirst(ens, slide, sel, r).final[0];
        const tf = timeFirst(ens, slide, sel, r).final[0];
        expect(Number.isNaN(t.mf) ? 0 : t.mf, `${ro.op}/${so.op} MF`).toBeCloseTo(mf, 5);
        expect(Number.isNaN(t.tf) ? 0 : t.tf, `${ro.op}/${so.op} TF`).toBeCloseTo(tf, 5);
      }
  });
  it('a flat voxel has no gap', () => {
    const r = route('std', 'max');
    expect(timeFirst(ens, slide, sel, r).final[1]).toBeCloseTo(
      memberFirst(ens, slide, sel, r).final[1],
      6,
    );
  });
});

describe('δ alignment', () => {
  it('Auto δ lines up the peaks, so mean, max loses its gap', () => {
    const d = autoDelta(ens, [0, 1, 2], 0);
    const s2 = new Slide(ens, d);
    const r = route('mean', 'max');
    const before =
      timeFirst(ens, slide, sel, r).final[0] - memberFirst(ens, slide, sel, r).final[0];
    const after = timeFirst(ens, s2, sel, r).final[0] - memberFirst(ens, s2, sel, r).final[0];
    expect(Math.abs(after)).toBeLessThan(Math.abs(before));
  });
});
