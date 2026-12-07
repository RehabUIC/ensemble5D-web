// picker.ts — what the left mouse button does in the 3D view, with the Unity viewer's rules (PickPress / PickDrag /
// PickHover):
//   press on a slice guide        → the core goes to that point of the cut; drag = it follows the mouse on the cut
//   press on a route frame        → the big volume shows that route
//   press on a crop handle        → drag it to cut the volume
//   press on a core's voxel       → that core is activated (its arrows show); drag = move it to the brightest point
//   press on an arrow (activated) → drag the core along that axis
//   press elsewhere in the volume → nothing;  press outside the volume → the core is deactivated
// Hovering lights the arrow or crop handle under the mouse.
import * as THREE from 'three';
import type { EnsembleScene } from '../render/ensembleScene';
import {
  clampToCrop,
  cropHi,
  cropLo,
  pickPoint,
  rayHitsVolume,
  voxelOf,
  type Voxel,
} from '../render/picking';
import {
  closestOnLine,
  handleTolerance,
  rayPointDistance,
  raySegmentDistance,
  worldRay,
} from '../render/rays';
import type { Store } from './store';
import type { Core, ViewState } from './state';

export interface PickerDeps {
  store: Store<ViewState>;
  scene: EnsembleScene;
  camera: THREE.Camera;
  dims: [number, number, number];
  /** the values shown in the big volume now */
  shown: () => Float32Array | null;
  /** a press that no volume handle took: frames, tables … (true = handled) */
  pressOther: (ray: THREE.Ray, ndc: THREE.Vector2) => boolean;
  /** a core was pressed: for the double click (opens its dock window) */
  onCorePress: (core: Core) => void;
  /** the tables: a run's row (press / drag / hover) and which core's table is under the ray */
  rowPress: (ray: THREE.Ray, hitsVolume: boolean) => boolean;
  rowDrag: (ray: THREE.Ray) => void;
  rowRelease: () => void;
  rowHover: (ray: THREE.Ray) => void;
  tableUnder: (ray: THREE.Ray) => Core | undefined;
  /**
   * the slice guides: the volume point (box space) under the ray on a cut. A press holds the cut under it (null:
   * the ray misses them); a drag stays on the held cut.
   */
  slicePress: (ray: THREE.Ray) => THREE.Vector3 | null;
  sliceDrag: (ray: THREE.Ray) => THREE.Vector3 | null;
  sliceRelease: () => void;
  /** the handles changed (redraw the markers) */
  changed: () => void;
}

export interface PickerState {
  hoverAxis: number;
  dragAxis: number;
  cropHover: number;
  cropDrag: number;
  /** the crosshair lines through the voxel: shown while dragging, then fading (0..1) */
  lineAlpha: number;
}

export const voxelLocal = (v: Voxel, [X, Y, Z]: [number, number, number]) =>
  new THREE.Vector3((v[0] + 0.5) / X - 0.5, (v[1] + 0.5) / Y - 0.5, (v[2] + 0.5) / Z - 0.5);

/** The initial offset as a quaternion (as EnsembleScene.setTurn builds it). */
export function offsetQuat(r: { x: number; y: number; z: number }): THREE.Quaternion {
  const d = THREE.MathUtils.degToRad;
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(d(r.x), d(r.y), d(r.z)));
}

/**
 * Visual axis a (X right, Y up, Z forward of the volume before the initial offset) is a data axis, with a sign
 * (the offset is quarter turns): returns that data axis and the signed unit vector along it (box space).
 */
export function visualAxis(a: number, off: THREE.Quaternion): { b: number; e: THREE.Vector3 } {
  const v = new THREE.Vector3().setComponent(a, 1).applyQuaternion(off.clone().invert());
  const ax = Math.abs(v.x);
  const ay = Math.abs(v.y);
  const az = Math.abs(v.z);
  const b = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
  const e = new THREE.Vector3().setComponent(b, v.getComponent(b) < 0 ? -1 : 1);
  return { b, e };
}

/** Arrow a of a core: from just outside its voxel outward along visual axis a, the same world length for all. */
export function arrowEnds(
  voxel: Voxel,
  dims: [number, number, number],
  off: THREE.Quaternion,
): [THREE.Vector3, THREE.Vector3][] {
  const longest = Math.max(...dims);
  return [0, 1, 2].map((a) => {
    const { b, e } = visualAxis(a, off);
    const n = dims[b];
    const s0 = voxelLocal(voxel, dims).addScaledVector(e, 0.9 / n);
    const s1 = s0.clone().addScaledVector(e, (0.13 * longest) / n); // 0.13 of the volume's size, in this axis
    return [s0, s1];
  });
}

/** Crop handle h (0..5: x lo, x hi, y lo, …) in box space. */
export function cropHandle(h: number, crop: ViewState['crop']): THREE.Vector3 {
  const lo = cropLo(crop);
  const hi = cropHi(crop);
  const p = lo.clone().add(hi).multiplyScalar(0.5);
  p.setComponent(h >> 1, (h & 1 ? hi : lo).getComponent(h >> 1));
  return p;
}

export function createPicker(deps: PickerDeps) {
  const { store, scene, camera, dims } = deps;
  const box = scene.main.pickMesh;
  const st: PickerState = {
    hoverAxis: -1,
    dragAxis: -1,
    cropHover: -1,
    cropDrag: -1,
    lineAlpha: 0,
  };
  let dragging: 'none' | 'voxel' | 'axis' | 'crop' | 'row' | 'slice' = 'none';
  let pickedLocal = new THREE.Vector3();
  let axisStart = { local: new THREE.Vector3(), s: 0 };
  let cropStart = { val: 0, s: 0 };

  const world = (p: THREE.Vector3) => {
    box.updateWorldMatrix(true, false);
    return p.clone().applyMatrix4(box.matrixWorld);
  };
  const worldVec = (e: THREE.Vector3) =>
    e.clone().applyMatrix3(new THREE.Matrix3().setFromMatrix4(box.matrixWorld));
  /** the size of a voxel in world units (its longest side) */
  const voxelWorld = () => {
    const s = new THREE.Vector3();
    box.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), s);
    return Math.max(Math.abs(s.x) / dims[0], Math.abs(s.y) / dims[1], Math.abs(s.z) / dims[2]);
  };
  const active = (s = store.get()) => s.cores.find((c) => c.id === s.activeCore);
  const off = () => offsetQuat(store.get().initialRot);

  function cropUnder(ray: THREE.Ray): number {
    const s = store.get();
    if (!s.showCropBox) return -1;
    let best = -1;
    let bestD = Infinity;
    for (let h = 0; h < 6; h++) {
      const p = world(cropHandle(h, s.crop));
      const d = rayPointDistance(ray, p);
      if (d < handleTolerance(ray, p, voxelWorld()) * 1.5 && d < bestD) {
        bestD = d;
        best = h;
      }
    }
    return best;
  }

  function arrowUnder(ray: THREE.Ray): number {
    const s = store.get();
    const c = active(s);
    if (!c || !s.armed) return -1;
    const ends = arrowEnds(c.voxel, dims, off());
    let best = -1;
    let bestD = Infinity;
    ends.forEach(([a, b], k) => {
      const w0 = world(a);
      const w1 = world(b);
      const d = raySegmentDistance(ray, w0, w1);
      if (d < handleTolerance(ray, w1, voxelWorld()) && d < bestD) {
        bestD = d;
        best = k;
      }
    });
    return best;
  }

  /** the core whose voxel is under the mouse (the active one first when two overlap) */
  function coreUnder(ray: THREE.Ray): Core | undefined {
    const s = store.get();
    let hit: Core | undefined;
    let hitD = Infinity;
    for (const c of s.cores) {
      const p = world(voxelLocal(c.voxel, dims));
      const d = rayPointDistance(ray, p) * (c.id === s.activeCore ? 0.98 : 1);
      if (d < handleTolerance(ray, p, voxelWorld()) * 1.3 && d < hitD) {
        hitD = d;
        hit = c;
      }
    }
    return hit;
  }

  function setVoxel(local: THREE.Vector3): void {
    const s = store.get();
    const c = active(s);
    if (!c) return;
    pickedLocal = clampToCrop(local.clone(), s.crop);
    const voxel = voxelOf(pickedLocal, dims);
    if (voxel.every((v, k) => v === c.voxel[k])) return;
    store.set({ cores: s.cores.map((k) => (k.id === c.id ? { ...k, voxel } : k)) });
  }

  return {
    state: st,

    press(ndc: THREE.Vector2): void {
      const ray = worldRay(camera, ndc);
      dragging = 'none';
      st.dragAxis = -1;
      // a slice guide (they stand in front of everything else): the core goes to the point pressed
      const onSlice = deps.slicePress(ray);
      if (onSlice) {
        dragging = 'slice';
        st.lineAlpha = 1;
        setVoxel(onSlice);
        deps.changed();
        return;
      }
      if (deps.pressOther(ray, ndc)) return;
      const s = store.get();
      // a crop handle
      const h = cropUnder(ray);
      if (h >= 0) {
        const a = h >> 1;
        const p = cropHandle(h, s.crop);
        const e = new THREE.Vector3().setComponent(a, 1);
        const sv = closestOnLine(ray, world(p), worldVec(e));
        if (sv !== null) {
          cropStart = { val: p.getComponent(a), s: sv };
          st.cropDrag = h;
          dragging = 'crop';
          deps.changed();
          return;
        }
      }
      // a run's row on the active core's table: select it, drag = shift it
      if (deps.rowPress(ray, rayHitsVolume(ray, box, s.crop))) {
        dragging = 'row';
        return;
      }
      const hit = coreUnder(ray);
      const c = active(s);
      const onVoxel = !!hit && hit.id === s.activeCore;
      // an arrow of the activated core (its voxel's centre wins over the arrows' roots)
      if (s.armed && !onVoxel) {
        const a = arrowUnder(ray);
        if (a >= 0 && c) {
          const { e } = visualAxis(a, off());
          const start = voxelLocal(c.voxel, dims);
          const sv = closestOnLine(ray, world(start), worldVec(e));
          if (sv !== null) {
            axisStart = { local: start, s: sv };
            pickedLocal = start.clone();
            st.dragAxis = a;
            dragging = 'axis';
            st.lineAlpha = 1;
            deps.changed();
          }
          return;
        }
      }
      if (hit) {
        store.set({ activeCore: hit.id, armed: true });
        pickedLocal = voxelLocal(hit.voxel, dims);
        dragging = 'voxel';
        st.lineAlpha = 1;
        deps.onCorePress(hit);
        return;
      }
      // a click on a core's table selects that core (activated, its arrows show; nothing moves)
      const onTable = deps.tableUnder(ray);
      if (onTable) {
        store.set({ activeCore: onTable.id, armed: true });
        deps.onCorePress(onTable);
        return;
      }
      // elsewhere in the volume: nothing; outside it: deactivate
      if (!rayHitsVolume(ray, box, s.crop) && s.armed) store.set({ armed: false });
    },

    drag(ndc: THREE.Vector2): void {
      if (dragging === 'none') return;
      const ray = worldRay(camera, ndc);
      const s = store.get();
      if (dragging === 'row') return deps.rowDrag(ray);
      if (dragging === 'crop') {
        const h = st.cropDrag;
        const a = h >> 1;
        const hi = (h & 1) === 1;
        const p = cropHandle(h, s.crop);
        const e = new THREE.Vector3().setComponent(a, 1);
        const sv = closestOnLine(ray, world(p.clone().setComponent(a, cropStart.val)), worldVec(e));
        if (sv === null) return;
        const u = cropStart.val + (sv - cropStart.s) + 0.5;
        const gap = 2 / dims[a]; // at least two voxels thick
        const key = (['x', 'y', 'z'] as const)[a];
        const lo = s.crop[`${key}0`];
        const hiV = s.crop[`${key}1`];
        const v = hi ? Math.min(1, Math.max(lo + gap, u)) : Math.max(0, Math.min(hiV - gap, u));
        const crop = { ...s.crop, [`${key}${hi ? 1 : 0}`]: v };
        // the active core's pick stays inside the box
        const c = active(s);
        const cores = c
          ? s.cores.map((k) =>
              k.id === c.id
                ? { ...k, voxel: voxelOf(clampToCrop(voxelLocal(k.voxel, dims), crop), dims) }
                : k,
            )
          : s.cores;
        store.set({ crop, cores });
        return;
      }
      st.lineAlpha = 1;
      if (dragging === 'slice') {
        const p = deps.sliceDrag(ray);
        if (p) setVoxel(p);
        return;
      }
      if (dragging === 'axis') {
        const { e } = visualAxis(st.dragAxis, off());
        const sv = closestOnLine(ray, world(axisStart.local), worldVec(e));
        if (sv !== null) setVoxel(axisStart.local.clone().addScaledVector(e, sv - axisStart.s));
        return;
      }
      const values = deps.shown();
      if (!values) return;
      const p = pickPoint({ ray, box, camera, values, dims, crop: s.crop, last: pickedLocal });
      if (p) setVoxel(p);
    },

    release(): void {
      if (dragging === 'row') deps.rowRelease();
      if (dragging === 'slice') deps.sliceRelease();
      if (dragging === 'none') return;
      dragging = 'none';
      st.dragAxis = -1;
      st.cropDrag = -1;
      deps.changed();
    },

    hover(ndc: THREE.Vector2): void {
      if (dragging !== 'none') return;
      const ray = worldRay(camera, ndc);
      deps.rowHover(ray);
      const ch = cropUnder(ray);
      let ah = -1;
      const s = store.get();
      const c = active(s);
      if (s.armed && c) {
        const p = world(voxelLocal(c.voxel, dims));
        if (rayPointDistance(ray, p) >= handleTolerance(ray, p, voxelWorld()) * 1.3)
          ah = arrowUnder(ray);
      }
      if (ch !== st.cropHover || ah !== st.hoverAxis) {
        st.cropHover = ch;
        st.hoverAxis = ah;
        deps.changed();
      }
    },

    /** fade the crosshair lines after a drag (call every frame); true while it changes */
    tick(dt: number): boolean {
      if (dragging === 'voxel' || dragging === 'axis' || dragging === 'slice' || st.lineAlpha <= 0)
        return false;
      st.lineAlpha = Math.max(0, st.lineAlpha - dt / 0.35);
      return true;
    },
  };
}
