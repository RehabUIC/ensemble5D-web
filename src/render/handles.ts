// handles.ts — the things you grab in the big volume, as in the Unity viewer:
//   the move arrows on the activated core's voxel (X red, Y green, Z blue; the one under the mouse is lit)
//   the six crop handles on the crop box (drag one to cut the volume)
// They live on the volume's root (uniform scale), placed through the box's turn, so they keep their shape
// however the data box is stretched.
import * as THREE from 'three';

export const AXIS_COLOURS = ['#ff5c5c', '#66eb85', '#5c9eff']; // soft red, fresh green, calm blue
export const CROP_COLOUR = new THREE.Color(0.25, 1, 0.7);

export interface ArrowInput {
  /** start and end of arrow a in box space */
  ends: [THREE.Vector3, THREE.Vector3][];
  hover: number;
  drag: number;
}

export class Handles {
  readonly group = new THREE.Group();
  private readonly arrows = new THREE.Group();
  private readonly crop = new THREE.Group();

  constructor() {
    this.group.add(this.arrows, this.crop);
    this.group.renderOrder = 20;
  }

  /** The arrows of the activated core (null: none). `box` is the volume's box (its local matrix places them). */
  setArrows(box: THREE.Object3D, a: ArrowInput | null): void {
    clear(this.arrows);
    if (!a) return;
    box.updateMatrix();
    a.ends.forEach(([s0, s1], k) => {
      const lit = a.drag >= 0 ? a.drag === k : a.hover === k;
      const faded = a.drag >= 0 && a.drag !== k; // dragging one: the others step back
      const colour = new THREE.Color(AXIS_COLOURS[k]);
      if (lit) colour.lerp(new THREE.Color('#ffffff'), 0.4);
      const mat = new THREE.MeshBasicMaterial({
        color: colour,
        transparent: true,
        opacity: faded ? 0.25 : 1,
        depthTest: false,
      });
      const p0 = s0.clone().applyMatrix4(box.matrix);
      const p1 = s1.clone().applyMatrix4(box.matrix);
      const r = lit ? 0.004 : 0.003; // half of Unity's 0.006 / 0.008 width (of the volume's size)
      const shaftEnd = p0.clone().lerp(p1, 0.7);
      this.arrows.add(rod(p0, shaftEnd, r, r, mat));
      this.arrows.add(rod(p0.clone().lerp(p1, 0.705), p1, r * 3.6, r * 0.05, mat));
    });
  }

  /** The six crop handles (null: crop box hidden). */
  setCrop(box: THREE.Object3D, points: THREE.Vector3[] | null, lit: number): void {
    clear(this.crop);
    if (!points) return;
    box.updateMatrix();
    points.forEach((p, k) => {
      const on = k === lit;
      const size = on ? 0.04 : 0.028;
      const colour = on ? CROP_COLOUR.clone().lerp(new THREE.Color('#ffffff'), 0.5) : CROP_COLOUR;
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(size, size, size),
        new THREE.MeshBasicMaterial({ color: colour, depthTest: false }),
      );
      m.position.copy(p.clone().applyMatrix4(box.matrix));
      m.quaternion.copy(box.quaternion);
      m.renderOrder = 21;
      this.crop.add(m);
    });
  }
}

/** A cone / cylinder from a to b (radius ra at a, rb at b). */
function rod(
  a: THREE.Vector3,
  b: THREE.Vector3,
  ra: number,
  rb: number,
  mat: THREE.Material,
): THREE.Mesh {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(rb, ra, len, 12);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a).lerp(b, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  m.renderOrder = 21;
  return m;
}

function clear(g: THREE.Group): void {
  for (const c of [...g.children]) {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    (m.material as THREE.Material)?.dispose?.();
    g.remove(c);
  }
}
