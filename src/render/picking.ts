// picking.ts — a click on the big volume picks the voxel with the highest value shown along the mouse ray
// (as the Unity viewer does), so you get what you see, not the box's front face.
import * as THREE from 'three';

export interface PickInput {
  camera: THREE.Camera;
  /** mouse position, −1..1 in both axes */
  ndc: THREE.Vector2;
  /** the big volume's mesh (its world matrix gives the box) */
  mesh: THREE.Object3D;
  /** the values shown in the big volume, X × Y × Z */
  values: Float32Array;
  dims: [number, number, number];
  crop: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
}

/** The voxel [x, y, z] with the largest value on the ray, or null where the ray shows nothing. */
export function pickVoxel(p: PickInput): [number, number, number] | null {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(p.ndc, p.camera);
  const inv = new THREE.Matrix4().copy(p.mesh.matrixWorld).invert();
  const o = ray.ray.origin.clone().applyMatrix4(inv);
  const d = ray.ray.direction.clone().transformDirection(inv); // direction in box space (unit length)
  // fix: transformDirection normalises; recover the true box-space direction for a stretched box
  const far = ray.ray.origin.clone().add(ray.ray.direction).applyMatrix4(inv);
  d.copy(far.sub(o)).normalize();

  const lo = new THREE.Vector3(p.crop.x0 - 0.5, p.crop.y0 - 0.5, p.crop.z0 - 0.5);
  const hi = new THREE.Vector3(p.crop.x1 - 0.5, p.crop.y1 - 0.5, p.crop.z1 - 0.5);
  let tNear = -Infinity;
  let tFar = Infinity;
  for (const k of ['x', 'y', 'z'] as const) {
    const inv1 = 1 / d[k];
    let t0 = (lo[k] - o[k]) * inv1;
    let t1 = (hi[k] - o[k]) * inv1;
    if (t0 > t1) [t0, t1] = [t1, t0];
    tNear = Math.max(tNear, t0);
    tFar = Math.min(tFar, t1);
  }
  tNear = Math.max(tNear, 0);
  if (!(tFar > tNear)) return null;

  const [X, Y, Z] = p.dims;
  const steps = 3 * Math.max(X, Y, Z);
  let best = 0;
  let pick: [number, number, number] | null = null;
  const q = new THREE.Vector3();
  for (let s = 0; s <= steps; s++) {
    q.copy(o).addScaledVector(d, tNear + ((tFar - tNear) * s) / steps);
    const x = Math.min(X - 1, Math.max(0, Math.floor((q.x + 0.5) * X)));
    const y = Math.min(Y - 1, Math.max(0, Math.floor((q.y + 0.5) * Y)));
    const z = Math.min(Z - 1, Math.max(0, Math.floor((q.z + 0.5) * Z)));
    const v = p.values[(z * Y + y) * X + x];
    if (v > best) {
      best = v;
      pick = [x, y, z];
    }
  }
  return pick;
}
