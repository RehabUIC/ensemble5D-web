// rays.ts — small geometry helpers for the mouse ray (as the Unity viewer's RayPointDistance, ClosestOnLine, …).
import * as THREE from 'three';

/** The mouse ray in world space. */
export function worldRay(camera: THREE.Camera, ndc: THREE.Vector2): THREE.Ray {
  const r = new THREE.Raycaster();
  r.setFromCamera(ndc, camera);
  return r.ray.clone();
}

/** The ray in an object's local space: origin and a direction whose length matches one world unit. */
export function localRay(
  ray: THREE.Ray,
  obj: THREE.Object3D,
): { o: THREE.Vector3; d: THREE.Vector3 } {
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
  const o = ray.origin.clone().applyMatrix4(inv);
  const d = ray.origin.clone().add(ray.direction).applyMatrix4(inv).sub(o);
  return { o, d };
}

/** Where the ray enters and leaves the box lo..hi (local space), or null when it misses. */
export function slabs(
  o: THREE.Vector3,
  d: THREE.Vector3,
  lo: THREE.Vector3,
  hi: THREE.Vector3,
): [number, number] | null {
  let tNear = -Infinity;
  let tFar = Infinity;
  for (const k of ['x', 'y', 'z'] as const) {
    if (Math.abs(d[k]) < 1e-12) {
      if (o[k] < lo[k] || o[k] > hi[k]) return null;
      continue;
    }
    let t0 = (lo[k] - o[k]) / d[k];
    let t1 = (hi[k] - o[k]) / d[k];
    if (t0 > t1) [t0, t1] = [t1, t0];
    tNear = Math.max(tNear, t0);
    tFar = Math.min(tFar, t1);
  }
  tNear = Math.max(tNear, 0);
  return tFar > tNear ? [tNear, tFar] : null;
}

export function rayPointDistance(ray: THREE.Ray, p: THREE.Vector3): number {
  return ray.distanceToPoint(p);
}

export function raySegmentDistance(ray: THREE.Ray, a: THREE.Vector3, b: THREE.Vector3): number {
  return Math.sqrt(ray.distanceSqToSegment(a, b));
}

/**
 * The parameter s of the point on the line p + s·e (e in world units) closest to the ray,
 * or null when they are nearly parallel.
 */
export function closestOnLine(ray: THREE.Ray, p: THREE.Vector3, e: THREE.Vector3): number | null {
  const d = ray.direction;
  const w = ray.origin.clone().sub(p);
  const a = d.dot(d);
  const b = d.dot(e);
  const c = e.dot(e);
  const dd = d.dot(w);
  const ee = e.dot(w);
  const den = a * c - b * b;
  if (Math.abs(den) < 1e-9 * a * c) return null;
  return (a * ee - b * dd) / den;
}

/** World tolerance for clicking a handle at p: about 1.2° of view, never less than a voxel. */
export function handleTolerance(ray: THREE.Ray, p: THREE.Vector3, voxelWorld: number): number {
  return Math.max(voxelWorld * 1.2, ray.origin.distanceTo(p) * 0.021);
}
