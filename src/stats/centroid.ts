// centroid.ts — where a run's blob is at one time step: the value-weighted centre of its voxels.
import type { Ensemble } from '../data/ensemble';

/** Centre of run e at step t in voxel coordinates, or null where the volume is empty. */
export function centroid(ens: Ensemble, e: number, t: number): [number, number, number] | null {
  const { X, Y, Z, N3 } = ens;
  const base = (e * ens.T + t) * N3;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let sw = 0;
  for (let z = 0, i = base; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++, i++) {
        const v = ens.data[i];
        if (!(v > 0)) continue;
        cx += v * x;
        cy += v * y;
        cz += v * z;
        sw += v;
      }
  return sw > 0 ? [cx / sw, cy / sw, cz / sw] : null;
}
