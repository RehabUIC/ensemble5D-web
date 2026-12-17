// travel.ts — "Value means: Travel": how far the tissue at each voxel has moved since the first time step.
//
// The distance is the speed (velocity.u8, voxels per step) added up over time, step by step (trapezoid rule):
//   travel(t) = travel(t − 1) + (speed(t − 1) + speed(t)) / 2,   travel(0) = 0.
// It is stored like the speed, as a byte per voxel, scaled so the largest travel of the whole ensemble is 255
// (the brightest colour).

export interface Travel {
  /** travel of every voxel, same layout as the data: byte / 255 * maxVoxels */
  bytes: Uint8Array;
  /** the largest travel anywhere, in voxels */
  maxVoxels: number;
}

/**
 * @param speed8 the speed bytes (byte / 255 * speedMax voxels per step), layout ((run * T + t) * N3 + v)
 */
export function travelFromSpeed(
  speed8: Uint8Array,
  M: number,
  T: number,
  N3: number,
  speedMax: number,
): Travel {
  const acc = new Float32Array(N3);
  // pass 1: the largest travel (in speed bytes)
  let max = 0;
  for (let e = 0; e < M; e++) {
    acc.fill(0);
    for (let t = 1; t < T; t++) {
      const a = (e * T + t - 1) * N3;
      const b = (e * T + t) * N3;
      for (let v = 0; v < N3; v++) {
        const d = (acc[v] += 0.5 * (speed8[a + v] + speed8[b + v]));
        if (d > max) max = d;
      }
    }
  }
  // pass 2: the bytes, 255 = the largest travel
  const bytes = new Uint8Array(M * T * N3);
  const k = max > 0 ? 255 / max : 0;
  for (let e = 0; e < M; e++) {
    acc.fill(0);
    for (let t = 1; t < T; t++) {
      const a = (e * T + t - 1) * N3;
      const b = (e * T + t) * N3;
      for (let v = 0; v < N3; v++) {
        acc[v] += 0.5 * (speed8[a + v] + speed8[b + v]);
        bytes[b + v] = Math.min(255, Math.round(acc[v] * k));
      }
    }
  }
  return { bytes, maxVoxels: (max / 255) * speedMax };
}
