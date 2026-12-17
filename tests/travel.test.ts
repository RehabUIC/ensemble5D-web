import { describe, expect, it } from 'vitest';
import { travelFromFlow } from '../src/data/travel';

// one run, a 12 × 4 × 4 volume; the coarse grid has a point at every voxel (stride 1), all moving along x.
// The tissue moves +1 voxel per step, then −1: out and back, like a breath.
function run(velX: number[]) {
  const [X, Y, Z] = [12, 4, 4];
  const T = velX.length;
  const per = X * Y * Z;
  const flow = new Int8Array(T * per * 3);
  for (let t = 0; t < T; t++) for (let p = 0; p < per; p++) flow[(t * per + p) * 3] = velX[t] * 127;
  return travelFromFlow({
    M: 1,
    T,
    X,
    Y,
    Z,
    flow,
    meta: { speed_max: 1, stride: 1, first: 0, grid: [X, Y, Z] },
    tissue: () => true,
  });
}

describe('travel: the distance from where the tissue was at t0', () => {
  it('goes up as the tissue moves away and back down as it returns', () => {
    // velocity at each step (the step from t to t+1 uses the mean of v(t) and v(t+1))
    const tr = run([1, 1, 1, 0, -1, -1, -1]);
    const N3 = 12 * 4 * 4;
    const mid = (2 * 4 + 2) * 12 + 6; // x = 6, y = 2, z = 2
    const series = Array.from({ length: 7 }, (_, t) => tr.bytes[t * N3 + mid]);
    expect(series[0]).toBe(0);
    // rises to the farthest (255) and comes back near 0
    const peak = series.indexOf(Math.max(...series));
    expect(series[peak]).toBe(255);
    for (let t = 1; t <= peak; t++) expect(series[t]).toBeGreaterThanOrEqual(series[t - 1]);
    for (let t = peak + 1; t < 7; t++) expect(series[t]).toBeLessThanOrEqual(series[t - 1]);
    expect(series[6]).toBeLessThan(60);
    // steps of 1, 1, 0.5, −0.5, −1, −1: positions 0, 1, 2, 2.5, 2, 1, 0
    expect(tr.maxVoxels).toBeCloseTo(2.5, 2);
  });
  it('no tissue: 0', () => {
    const tr = travelFromFlow({
      M: 1,
      T: 3,
      X: 2,
      Y: 1,
      Z: 1,
      flow: new Int8Array(3 * 2 * 3).fill(100),
      meta: { speed_max: 1, stride: 1, first: 0, grid: [2, 1, 1] },
      tissue: () => false,
    });
    expect(Array.from(tr.bytes).every((b) => b === 0)).toBe(true);
  });
});
