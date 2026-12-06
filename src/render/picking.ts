// picking.ts — the mouse ray through the big volume finds the brightest point on it (as the Unity viewer's
// PickVoxel): interpolated, not snapped, so the pick moves smoothly with the mouse. Where the ray shows
// nothing, the pick keeps the depth of the last pick, so it still follows the mouse.
import * as THREE from 'three';
import { localRay, slabs } from './rays';

export type Crop = { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
export type Voxel = [number, number, number];

export interface PickInput {
  ray: THREE.Ray;
  /** the big volume's box (local −0.5..0.5) */
  box: THREE.Object3D;
  camera: THREE.Camera;
  /** the values shown in the big volume, X × Y × Z */
  values: Float32Array;
  dims: [number, number, number];
  crop: Crop;
  /** the last pick (box space), for the depth where the ray shows nothing */
  last?: THREE.Vector3;
}

export const cropLo = (c: Crop) => new THREE.Vector3(c.x0 - 0.5, c.y0 - 0.5, c.z0 - 0.5);
export const cropHi = (c: Crop) => new THREE.Vector3(c.x1 - 0.5, c.y1 - 0.5, c.z1 - 0.5);

/** Whether the ray passes through the (cropped) volume. */
export function rayHitsVolume(ray: THREE.Ray, box: THREE.Object3D, crop: Crop): boolean {
  const { o, d } = localRay(ray, box);
  return slabs(o, d, cropLo(crop), cropHi(crop)) !== null;
}

/** The voxel holding a box-space point. */
export function voxelOf(p: THREE.Vector3, [X, Y, Z]: [number, number, number]): Voxel {
  const f = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor((v + 0.5) * n)));
  return [f(p.x, X), f(p.y, Y), f(p.z, Z)];
}

/** Trilinear sample at a box-space point (as the GPU texture sampler). */
function sample(
  values: Float32Array,
  [X, Y, Z]: [number, number, number],
  p: THREE.Vector3,
): number {
  const fx = Math.min(X - 1, Math.max(0, (p.x + 0.5) * X - 0.5));
  const fy = Math.min(Y - 1, Math.max(0, (p.y + 0.5) * Y - 0.5));
  const fz = Math.min(Z - 1, Math.max(0, (p.z + 0.5) * Z - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const z0 = Math.floor(fz);
  const x1 = Math.min(X - 1, x0 + 1);
  const y1 = Math.min(Y - 1, y0 + 1);
  const z1 = Math.min(Z - 1, z0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const tz = fz - z0;
  const v = (x: number, y: number, z: number) => values[(z * Y + y) * X + x] || 0;
  const c00 = v(x0, y0, z0) * (1 - tx) + v(x1, y0, z0) * tx;
  const c10 = v(x0, y1, z0) * (1 - tx) + v(x1, y1, z0) * tx;
  const c01 = v(x0, y0, z1) * (1 - tx) + v(x1, y0, z1) * tx;
  const c11 = v(x0, y1, z1) * (1 - tx) + v(x1, y1, z1) * tx;
  return (c00 * (1 - ty) + c10 * ty) * (1 - tz) + (c01 * (1 - ty) + c11 * ty) * tz;
}

/** The brightest point on the ray inside the crop box (box space), or null when the ray misses the volume. */
export function pickPoint(p: PickInput): THREE.Vector3 | null {
  const { o, d } = localRay(p.ray, p.box);
  const lo = cropLo(p.crop);
  const hi = cropHi(p.crop);
  const span = slabs(o, d, lo, hi);
  if (!span) return null;
  const [tNear, tFar] = span;
  const [X, Y, Z] = p.dims;
  const voxel = Math.min(1 / X, 1 / Y, 1 / Z);
  const len = (tFar - tNear) * d.length();
  const steps = Math.min(4096, Math.max(2, Math.ceil(len / (voxel * 0.25))));
  const q = new THREE.Vector3();
  let best = 0;
  let bestT = -1;
  for (let s = 0; s <= steps; s++) {
    const t = tNear + ((tFar - tNear) * s) / steps;
    const v = sample(p.values, p.dims, q.copy(o).addScaledVector(d, t));
    if (v > best) {
      best = v;
      bestT = t;
    }
  }
  if (bestT >= 0) {
    // refine around the best sample so the point moves smoothly with the mouse
    const hStep = (tFar - tNear) / steps;
    for (let k = 0; k < 2; k++)
      for (let s = -4; s <= 4; s++) {
        const t = Math.min(tFar, Math.max(tNear, bestT + s * hStep * 0.25));
        const v = sample(p.values, p.dims, q.copy(o).addScaledVector(d, t));
        if (v > best) {
          best = v;
          bestT = t;
        }
      }
  } else {
    // nothing shown on this ray: the last pick's depth (or the middle of the volume)
    const ref = p.last ?? new THREE.Vector3();
    const fwd = new THREE.Vector3();
    p.camera.getWorldDirection(fwd);
    // the plane through the last pick facing the camera, in box space: its normal is Mᵀ·forward
    const f = fwd.applyMatrix3(new THREE.Matrix3().setFromMatrix4(p.box.matrixWorld).transpose());
    const den = d.dot(f);
    bestT = Math.abs(den) > 1e-9 ? ref.clone().sub(o).dot(f) / den : (tNear + tFar) / 2;
    bestT = Math.min(tFar, Math.max(tNear, bestT));
  }
  return clampToCrop(o.clone().addScaledVector(d, bestT), p.crop);
}

export function clampToCrop(p: THREE.Vector3, c: Crop): THREE.Vector3 {
  return p.clamp(cropLo(c), cropHi(c));
}
