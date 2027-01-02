import { describe, expect, it } from 'vitest';
import { runChain, type ChainSpec } from '../src/backend/job';
import { makeEnsemble, pickVoxels, sliceVoxels } from '../src/data/ensemble';
import { above, sigma, rho, RUN_MENU_ANALYTICAL, TIME_MENU } from '../src/stats/ops';

// 4 runs × 6 steps × 30 voxels of 8-bit-like values (many equal ones, as in the CT data sets)
const M = 4;
const T = 6;
const N = 30;
const data = new Float32Array(M * T * N);
let seed = 7;
const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < data.length; i++) data[i] = Math.floor(next() * 6) / 255;
const ens = makeEnsemble(
  { M, T, X: N, Y: 1, Z: 1, data_min: 0, data_max: 1, data_file: '', member_params: [1, 2, 4, 5] },
  data,
);
const all = (n: number) => Array.from({ length: n }, (_, k) => k);
const slid = { kappa: 0.5, p0: 2, extra: [0, 0.25, 0, -0.5], blend: 1 };

describe('ties are decided by rule, not by the last digit', () => {
  it('numbers closer than a tie are not above each other', () => {
    expect(above(0.4 + 1e-9, 0.4)).toBe(false);
    expect(above(Math.fround(0.4), 0.4)).toBe(false); // a stored 0.4 is not above the threshold 0.4
    expect(above(0.41, 0.4)).toBe(true);
    expect(above(1e-9, 0)).toBe(true);
    expect(above(0, 0)).toBe(false);
  });
  it('argmax: the first step of a plateau is the peak, whatever the rounding of the later ones', () => {
    const ctx = { h: 0.5, scrubIndex: 0, noPeakZero: true };
    const scratch = new Float64Array(8);
    const plateau = [0.1, 0.7, 0.7 * (1 + 1e-12), 0.7, 0.2];
    expect(sigma('argmax', plateau, 5, ctx, scratch)).toBeCloseTo(2 / 5, 12);
    expect(sigma('max', plateau, 5, ctx, scratch)).toBe(0.7 * (1 + 1e-12)); // the value itself is untouched
    expect(sigma('argmax', [0.1, 0.7, 0.71, 0.2], 4, ctx, scratch)).toBeCloseTo(3 / 4, 12);
  });
  it('frac > h: a value on the threshold is not above it', () => {
    const ctx = { h: 0.4, scrubIndex: 0, noPeakZero: true };
    const scratch = new Float64Array(8);
    const v = [Math.fround(0.4), 0.4, 0.5, 0.3];
    expect(sigma('frac', v, 4, ctx, scratch)).toBe(1 / 4);
    expect(rho('frac', Float64Array.from(v), 4, { h: 0.4 })).toBe(1 / 4);
  });
});

describe('the data cut up for the worker threads', () => {
  it('pickVoxels and sliceVoxels keep every run and step of the voxels they take', () => {
    const part = sliceVoxels(ens, 10, 17);
    const some = pickVoxels(ens, [3, 29, 11]);
    expect(part.N3).toBe(7);
    expect(some.params).toEqual(ens.params);
    for (let e = 0; e < M; e++)
      for (let t = 0; t < T; t++) {
        expect(part.data[(e * T + t) * 7 + 2]).toBe(data[(e * T + t) * N + 12]);
        expect(some.data[(e * T + t) * 3 + 1]).toBe(data[(e * T + t) * N + 29]);
      }
  });
  it('every route worked out in parts is the route worked out whole', () => {
    const cuts = [0, 7, 7, 19, N]; // (one part is empty, as with more threads than voxels)
    for (const order of ['mf', 'tf'] as const)
      for (const { op: r } of RUN_MENU_ANALYTICAL)
        for (const { op: s } of TIME_MENU)
          for (const delta of [slid, { ...slid, blend: 0 }]) {
            const spec: ChainSpec = {
              order,
              delta,
              sel: { runs: [0, 2, 3], steps: all(T).slice(1), tNow: 2, h: 2 / 255 },
              route: { rho: r, sigma: s, oneRun: 2 },
            };
            const whole = runChain(ens, spec);
            const first = new Float32Array(N);
            const final = new Float32Array(N);
            for (let k = 0; k + 1 < cuts.length; k++) {
              const got = runChain(sliceVoxels(ens, cuts[k], cuts[k + 1]), spec);
              first.set(got.first, cuts[k]);
              final.set(got.final, cuts[k]);
            }
            expect(first).toEqual(whole.first);
            expect(final).toEqual(whole.final);
          }
  });
});
