// slicePlanes.ts — the three flat cuts of the slice guides (sliceView.ts), as pure maths:
//   sagittal  cuts across visual X (the red arrow): the volume seen from its left, depth across, height up
//   coronal   cuts across visual Z (the blue arrow): the volume seen from the front, width across, height up
//   axial     cuts across visual Y (the green arrow): the volume seen from above, width across, depth up (far = up)
// A panel point is (u, v), 0..1 from the panel's left / bottom; a volume point is in box space (−0.5..0.5).
import * as THREE from 'three';

export interface SlicePlane {
  /** the data axis the cut is made across (0 x, 1 y, 2 z) */
  n: number;
  /** the data axes lying across the panel (left → right) and up it */
  h: number;
  v: number;
  /** +1: that data axis grows to the right / upward on the panel; −1: the other way */
  hs: number;
  vs: number;
}

/**
 * Where each data axis points in the volume's root space before the mouse turn: the box's mirror (its scale's
 * signs), then the initial offset.
 */
export function dataAxisDirs(boxScale: THREE.Vector3, offset: THREE.Quaternion): THREE.Vector3[] {
  return [0, 1, 2].map((b) =>
    new THREE.Vector3()
      .setComponent(b, Math.sign(boxScale.getComponent(b)) || 1)
      .applyQuaternion(offset),
  );
}

/**
 * The sagittal, coronal and axial cut for a volume whose data axes point along `dirs` (see dataAxisDirs; the
 * initial offset is quarter turns, so each data axis lies along one root axis).
 */
export function slicePlanes(dirs: THREE.Vector3[]): {
  sagittal: SlicePlane;
  coronal: SlicePlane;
  axial: SlicePlane;
} {
  // the data axis lying along root axis r (0 right, 1 up, 2 towards the viewer), and its sign there
  const along = (r: number) => {
    let b = 0;
    for (let k = 1; k < 3; k++)
      if (Math.abs(dirs[k].getComponent(r)) > Math.abs(dirs[b].getComponent(r))) b = k;
    return { b, s: dirs[b].getComponent(r) < 0 ? -1 : 1 };
  };
  const right = along(0);
  const up = along(1);
  const near = along(2);
  return {
    // seen from the left: what is nearer the viewer is further right on the panel
    sagittal: { n: right.b, h: near.b, hs: near.s, v: up.b, vs: up.s },
    coronal: { n: near.b, h: right.b, hs: right.s, v: up.b, vs: up.s },
    // seen from above, as it stands under the volume: the same width across, what is farther is further up
    axial: { n: up.b, h: right.b, hs: right.s, v: near.b, vs: -near.s },
  };
}

/** Where a volume point (box space) is on the panel. */
export function boxToSlice(p: SlicePlane, at: THREE.Vector3): { u: number; v: number } {
  const c = (axis: number, sign: number) =>
    sign > 0 ? at.getComponent(axis) + 0.5 : 0.5 - at.getComponent(axis);
  return { u: c(p.h, p.hs), v: c(p.v, p.vs) };
}

/** The volume point (box space) at a panel point, in the cut through `at`. */
export function sliceToBox(p: SlicePlane, u: number, v: number, at: THREE.Vector3): THREE.Vector3 {
  const out = at.clone();
  out.setComponent(p.h, p.hs > 0 ? u - 0.5 : 0.5 - u);
  out.setComponent(p.v, p.vs > 0 ? v - 0.5 : 0.5 - v);
  return out;
}

/** The free part of the view around the volume (the volume's root units). */
export interface SliceRoom {
  /** how far it reaches from the volume's centre: to the left, to the right, downward */
  left: number;
  right: number;
  down: number;
  /** the height kept free above a panel for its label */
  label: number;
}

/** A panel's place: its centre (from the volume's centre) and its size. */
export interface PanelPlace {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where the three panels stand around the volume, each on the side it shares an axis with:
 *   the sagittal cut left of it and the coronal cut right of it, level with it (the same height up);
 *   the axial cut under it (the same width across).
 * `size`: each cut's width and height at the volume's scale; `beside`, `below`: how far from the volume's centre
 * the panels start, sideways and downward (clear of the volume as it turns).
 * A panel's scale against the volume is as large as its room allows, never above 1 (the volume's own scale: a
 * crosshair then stands level with the voxel, or under it), never below `least`. The two side panels have one
 * scale (`side`), the axial one its own (`under`): the room below is usually the shorter.
 */
export function sliceLayout(
  size: { sagittal: [number, number]; coronal: [number, number]; axial: [number, number] },
  beside: number,
  below: number,
  room: SliceRoom,
  least = 0.4,
): { side: number; under: number; sagittal: PanelPlace; coronal: PanelPlace; axial: PanelPlace } {
  const share = (space: number, need: number) => space / Math.max(need, 1e-6);
  const scale = (fit: number) => Math.min(1, Math.max(least, fit));
  const side = scale(
    Math.min(
      share(room.left - beside, size.sagittal[0]),
      share(room.right - beside, size.coronal[0]),
    ),
  );
  const under = scale(share(room.down - below - room.label, size.axial[1]));
  const [sw, sh] = size.sagittal.map((v) => v * side);
  const [cw, ch] = size.coronal.map((v) => v * side);
  const [aw, ah] = size.axial.map((v) => v * under);
  return {
    side,
    under,
    sagittal: { x: -(beside + sw / 2), y: 0, w: sw, h: sh },
    coronal: { x: beside + cw / 2, y: 0, w: cw, h: ch },
    axial: { x: 0, y: -(below + room.label + ah / 2), w: aw, h: ah },
  };
}
