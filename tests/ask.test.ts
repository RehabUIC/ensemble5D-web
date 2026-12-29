import { describe, expect, it } from 'vitest';
import { factsOf, parsePlan, unknownNumbers } from '../src/ask/ask';

describe('parsePlan', () => {
  it('reads a valid plan', () => {
    expect(parsePlan('{"over_runs":"std","over_time":"max","show":"TF"}')).toEqual({
      over_runs: 'std',
      over_time: 'max',
      show: 'TF',
    });
  });
  it('refuses unknown options and broken JSON', () => {
    expect(parsePlan('{"over_runs":"sum","over_time":"max","show":"TF"}')).toBeNull();
    expect(parsePlan('{"over_runs":"mean","over_runs":"mean","show":"MF"}')).toBeNull();
    expect(parsePlan('not json')).toBeNull();
  });
});

describe('factsOf', () => {
  const n = { voxel: [1, 2, 3] as [number, number, number], runs: 10, steps: 20 };
  it('says the order does not matter when TF and MF agree', () => {
    const f = factsOf(
      { over_runs: 'mean', over_time: 'mean', show: 'MF' },
      { ...n, tf: 0.5, mf: 0.5 },
    );
    expect(f.facts.order_gap).toBe(0);
    expect(f.findings[0]).toContain('does not matter');
  });
  it('says which order is larger when they differ', () => {
    const f = factsOf(
      { over_runs: 'mean', over_time: 'max', show: 'gap' },
      { ...n, tf: 0.8, mf: 0.5 },
    );
    expect(f.facts.order_gap).toBe(0.3);
    expect(f.findings[0]).toContain('time first is larger');
  });
  it('turns argmax into a time step', () => {
    // argmax = (step + 1) / n: 0.5 with 20 steps is step 9
    const f = factsOf(
      { over_runs: 'mean', over_time: 'argmax', show: 'MF' },
      { ...n, tf: 0.5, mf: 0.5 },
    );
    expect(Object.entries(f.facts).find(([k]) => k.startsWith('member_first_value'))?.[1]).toBe(9);
  });
  it('flags a voxel without signal', () => {
    const f = factsOf(
      { over_runs: 'std', over_time: 'argmax', show: 'TF' },
      { ...n, tf: NaN, mf: 0 },
    );
    expect(f.findings[0]).toContain('no clear signal');
  });
});

describe('unknownNumbers', () => {
  const facts = { tf: 0.243, mf: 0.241, voxel: '(29, 30, 22)' };
  it('accepts facts and their rounded forms', () => {
    expect(unknownNumbers('TF is 0.243, about 0.24, at voxel (29, 30, 22).', facts)).toEqual([]);
  });
  it('flags a made-up number', () => {
    expect(unknownNumbers('The value is 0.71.', facts)).toEqual([0.71]);
  });
});
