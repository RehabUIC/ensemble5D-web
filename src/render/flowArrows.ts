// flowArrows.ts — Value means: Velocity, "Show arrows": a 3D arrow at every point of a coarse grid in the big volume.
// Each arrow points the way the tissue moves at the current time step (the mean of the lit runs); its length and
// colour give the speed (short and blue = slow, long and red = fast). One InstancedMesh: one draw call for all.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VelocityMeta } from '../data/ensemble';

const SLOW = new THREE.Color('#378ADD');
const FAST = new THREE.Color('#E24B4A');

export interface FlowInput {
  /** 3 signed bytes per grid point: ((((run * T + t) * gz + k) * gy + j) * gx + i) * 3 */
  flow: Int8Array;
  meta: VelocityMeta;
  T: number;
  dims: [number, number, number];
  runs: number[];
  time: number;
  /** run e's alignment while it is applied: aligned voxel → voxel as scanned, scanned vector → aligned */
  mapFor: (e: number) => {
    toSource: (x: number, y: number, z: number) => [number, number, number];
    toAligned: (vx: number, vy: number, vz: number) => [number, number, number];
  } | null;
}

export class FlowArrows {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh | null = null;
  private readonly geometry: THREE.BufferGeometry;
  // drawn after the volume and on top of its glow, so the arrows keep their colours
  private readonly material = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    transparent: true,
    depthTest: false,
  });

  constructor() {
    // an arrow of length 1 along +y, from 0 to 1: a shaft and a head
    const shaft = new THREE.CylinderGeometry(0.06, 0.06, 0.62, 8);
    shaft.translate(0, 0.31, 0);
    const head = new THREE.ConeGeometry(0.17, 0.38, 10);
    head.translate(0, 0.81, 0);
    this.geometry = mergeGeometries([shaft, head]) as THREE.BufferGeometry;
    shaft.dispose();
    head.dispose();
    this.group.name = 'velocity arrows';
  }

  clear(): void {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.mesh = null;
    }
  }

  /** Draws the arrows of the lit runs at the current time, in the frame of `box` (the big volume's box). */
  update(input: FlowInput, box: THREE.Object3D): void {
    const { flow, meta, T, dims, runs, time } = input;
    const [X, Y, Z] = dims;
    const [gx, gy, gz] = meta.grid;
    const per = gx * gy * gz;
    // the arrows sit in the box's frame without its (uneven) scale, so they keep their shape
    this.group.position.copy(box.position);
    this.group.quaternion.copy(box.quaternion);
    const sc = box.scale; // x, y and -z: the box's size per axis (z mirrored)
    const cell = (meta.stride * Math.abs(sc.x)) / X; // grid spacing in the box's units
    const maps = runs.map((e) => input.mapFor(e));
    const k = 1 / 127;
    const read = (e: number, i: number, j: number, kk: number): [number, number, number] => {
      const at = ((e * T + time) * per + (kk * gy + j) * gx + i) * 3;
      return [flow[at] * k, flow[at + 1] * k, flow[at + 2] * k];
    };
    const near = (v: number, n: number) =>
      Math.min(n - 1, Math.max(0, Math.round((v - meta.first) / meta.stride)));

    const pos: THREE.Vector3[] = [];
    const dir: THREE.Vector3[] = [];
    const spd: number[] = [];
    for (let kk = 0; kk < gz; kk++)
      for (let j = 0; j < gy; j++)
        for (let i = 0; i < gx; i++) {
          const x = meta.first + i * meta.stride;
          const y = meta.first + j * meta.stride;
          const z = meta.first + kk * meta.stride;
          let vx = 0;
          let vy = 0;
          let vz = 0;
          let n = 0;
          runs.forEach((e, r) => {
            const m = maps[r];
            let v: [number, number, number];
            if (m) {
              // aligned: read where this voxel's content came from, turn the arrow with the run
              const [sx, sy, sz] = m.toSource(x, y, z);
              v = m.toAligned(...read(e, near(sx, gx), near(sy, gy), near(sz, gz)));
            } else v = read(e, i, j, kk);
            if (v[0] === 0 && v[1] === 0 && v[2] === 0) return; // no tissue there in this run
            vx += v[0];
            vy += v[1];
            vz += v[2];
            n++;
          });
          if (!n) continue;
          // voxels per step (fraction of speed_max) → the box's frame (z mirrored like the data)
          const d = new THREE.Vector3(
            (vx / n / X) * sc.x,
            (vy / n / Y) * sc.y,
            (vz / n / Z) * sc.z,
          );
          const s = Math.hypot(vx, vy, vz) / n; // 0..1 of speed_max
          if (s < 0.04 || d.lengthSq() === 0) continue;
          pos.push(
            new THREE.Vector3(
              ((x + 0.5) / X - 0.5) * sc.x,
              ((y + 0.5) / Y - 0.5) * sc.y,
              ((z + 0.5) / Z - 0.5) * sc.z,
            ),
          );
          dir.push(d.normalize());
          spd.push(Math.min(1, s));
        }

    if (!this.mesh || this.mesh.instanceMatrix.count < pos.length) {
      this.clear();
      this.mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(pos.length, 1));
      this.mesh.frustumCulled = false;
      this.mesh.renderOrder = 10;
      this.group.add(this.mesh);
    }
    const mesh = this.mesh;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color();
    pos.forEach((p, n) => {
      const len = cell * (0.35 + 1.25 * spd[n]); // longer = faster
      const w = cell * 0.7;
      q.setFromUnitVectors(up, dir[n]);
      m.compose(p.clone().addScaledVector(dir[n], -len / 2), q, new THREE.Vector3(w, len, w));
      mesh.setMatrixAt(n, m);
      mesh.setColorAt(n, c.copy(SLOW).lerp(FAST, spd[n]));
    });
    mesh.count = pos.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}
