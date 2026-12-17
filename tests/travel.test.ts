import { describe, expect, it } from 'vitest';
import { travelFromSpeed } from '../src/data/travel';

describe('travel: the speed added up from the first time step', () => {
  it('starts at 0, grows by the mean speed of each step, the largest = 255', () => {
    // 2 runs × 4 steps × 1 voxel; run 0 moves at speed byte 100 every step, run 1 stands still
    const speed = new Uint8Array([100, 100, 100, 100, 0, 0, 0, 0]);
    const t = travelFromSpeed(speed, 2, 4, 1, 2);
    expect(Array.from(t.bytes)).toEqual([0, 85, 170, 255, 0, 0, 0, 0]);
    expect(t.maxVoxels).toBeCloseTo((300 / 255) * 2, 6); // 3 steps × 100/255 × 2 voxels
  });
  it('trapezoid: a step from speed 0 to 200 adds 100', () => {
    const t = travelFromSpeed(new Uint8Array([0, 200, 0]), 1, 3, 1, 1);
    expect(t.maxVoxels).toBeCloseTo(200 / 255, 6);
    expect(Math.abs(t.bytes[1] - 127.5)).toBeLessThanOrEqual(0.5); // half way
    expect(t.bytes[2]).toBe(255);
  });
});
