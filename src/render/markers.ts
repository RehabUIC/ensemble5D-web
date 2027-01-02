// markers.ts — what is drawn inside the big volume besides the data:
//   cores: the picked voxel's outline and its X / Y / Z lines while it is dragged (as in Unity); the link up to
//   its table and its "core n" label belong to the table (tableView.ts); while the slice guides show, the outline
//   of each of their cuts where it lies in the volume
//   arrows: where each run's blob moves next (Show direction)
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

const AXIS = ['#ff5c5c', '#66eb85', '#5c9eff']; // X soft red, Y green, Z blue

export interface CoreMarkerInput {
  id: number;
  label: string;
  colour: string;
  /** voxel centre in box space (−0.5..0.5) */
  at: THREE.Vector3;
  /** voxel size in box space */
  voxel: THREE.Vector3;
  active: boolean;
  /** the crosshair through the voxel (0..1): shown while it is dragged, then fading */
  lineAlpha: number;
  /** the data axis lying along each visual axis X, Y, Z (after the initial offset) */
  axes: number[];
  /** the slice guides' cuts through this voxel: the data axis each is made across, its colour, how shown (0..1) */
  cuts?: { axis: number; colour: string }[];
  cutAlpha?: number;
}

/** Draws every core's markers into `parent` (the big volume's box). */
export function drawCores(parent: THREE.Group, cores: CoreMarkerInput[]): void {
  disposeChildren(parent);
  for (const c of cores) {
    const g = new THREE.Group();
    const fade = c.active ? 1 : 0.35;
    if (c.active && c.lineAlpha > 0.001) {
      // three lines through the voxel, along the visual X, Y and Z, across the whole box
      c.axes.forEach((b, k) => {
        const a = c.at.clone().setComponent(b, -0.5);
        const e = c.at.clone().setComponent(b, 0.5);
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([a, e]),
          new THREE.LineBasicMaterial({
            color: AXIS[k],
            transparent: true,
            opacity: c.lineAlpha,
            depthTest: false,
          }),
        );
        line.renderOrder = 10;
        g.add(line);
      });
    }
    if (c.cuts && (c.cutAlpha ?? 0) > 0.001) {
      // each cut of the slice guides: a faint rectangle across the box, in its panel's frame colour
      for (const cut of c.cuts) {
        const [p, q] = [0, 1, 2].filter((k) => k !== cut.axis);
        const corner = (sp: number, sq: number) =>
          c.at.clone().setComponent(p, sp).setComponent(q, sq);
        const loop = new THREE.LineLoop(
          new THREE.BufferGeometry().setFromPoints([
            corner(-0.5, -0.5),
            corner(0.5, -0.5),
            corner(0.5, 0.5),
            corner(-0.5, 0.5),
          ]),
          new THREE.LineBasicMaterial({
            color: cut.colour,
            transparent: true,
            opacity: 0.45 * (c.cutAlpha ?? 0),
            depthTest: false,
          }),
        );
        loop.renderOrder = 9;
        g.add(loop);
      }
    }
    // the voxel itself: a small box outline in the core's colour
    const cube = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(c.voxel.x, c.voxel.y, c.voxel.z)),
      new THREE.LineBasicMaterial({
        color: c.colour,
        transparent: true,
        opacity: fade,
        depthTest: false,
      }),
    );
    cube.position.copy(c.at);
    cube.renderOrder = 11;
    g.add(cube);
    parent.add(g);
  }
}

/** Arrows from each run's blob centre at this step to the next step. */
export function drawArrows(
  parent: THREE.Group,
  arrows: { from: THREE.Vector3; to: THREE.Vector3; colour: string }[],
): void {
  disposeChildren(parent);
  for (const a of arrows) {
    const dir = a.to.clone().sub(a.from);
    const len = dir.length();
    if (len < 1e-4) continue;
    const arrow = new THREE.ArrowHelper(
      dir.normalize(),
      a.from,
      len,
      a.colour,
      Math.min(0.06, len * 0.4),
      0.03,
    );
    parent.add(arrow);
  }
}

function disposeChildren(g: THREE.Group): void {
  for (const child of [...g.children]) {
    child.traverse((o) => {
      if (o instanceof CSS2DObject) o.element.remove();
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose?.();
    });
    g.remove(child);
  }
}
