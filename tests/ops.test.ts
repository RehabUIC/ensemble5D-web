import { describe, expect, it } from 'vitest';
import { median, rho, sigma, std } from '../src/stats/ops';

const f = (a: number[]) => Float64Array.from(a);
const tctx = { h: 0.5, scrubIndex: 0, noPeakZero: true };

describe('ρ across runs', () => {
  it('mean, max, min, median, std', () => {
    const v = [0.1, 0.9, 0.4];
    expect(rho('mean', f(v), 3, { h: 0.5 })).toBeCloseTo(0.4667, 4);
    expect(rho('max', f(v), 3, { h: 0.5 })).toBe(0.9);
    expect(rho('none', f(v), 3, { h: 0.5 })).toBe(0.9); // none = overlay = max
    expect(rho('min', f(v), 3, { h: 0.5 })).toBe(0.1);
    expect(rho('median', f(v), 3, { h: 0.5 })).toBe(0.4);
    expect(rho('std', f(v), 3, { h: 0.5 })).toBeCloseTo(std(v, 3), 10);
  });
  it('frac > h is the share above h', () => {
    expect(rho('frac', f([0.2, 0.6, 0.7]), 3, { h: 0.5 })).toBeCloseTo(2 / 3, 10);
  });
  it('slope over p', () => {
    expect(rho('slope', f([1, 3, 5]), 3, { h: 0, params: [0, 1, 2] })).toBeCloseTo(2, 10);
  });
  it('one run picks that run', () => {
    expect(rho('one', f([0.1, 0.2, 0.3]), 3, { h: 0, oneIndex: 2 })).toBe(0.3);
  });
});

describe('σ over time', () => {
  const s = new Float64Array(8);
  it('skips missing values', () => {
    expect(sigma('mean', [1, NaN, 3], 3, tctx, s)).toBe(2);
  });
  it('argmax is (position + 1) / steps; no peak gives 0 or NaN', () => {
    expect(sigma('argmax', [0.1, 0.9, 0.2, 0.3], 4, tctx, s)).toBe(0.5);
    expect(sigma('argmax', [0, 0, 0], 3, tctx, s)).toBe(0);
    expect(sigma('argmax', [0, 0, 0], 3, { ...tctx, noPeakZero: false }, s)).toBeNaN();
  });
  it('std is the population std', () => {
    expect(sigma('std', [1, 3], 2, tctx, s)).toBe(1);
  });
  it('median of an even count averages the middle two', () => {
    expect(median([4, 1, 3, 2], 4)).toBe(2.5);
  });
});
