// markers.ts — what is drawn inside the big volume besides the data:
//   cores: the picked voxel with its X / Y / Z lines and its "core n" label (as in the Unity viewer)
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
}

/** Draws every core's markers into `parent` (the big volume's box). */
export function drawCores(parent: THREE.Group, cores: CoreMarkerInput[]): void {
  disposeChildren(parent);
  for (const c of cores) {
    const g = new THREE.Group();
    const fade = c.active ? 1 : 0.35;
    if (c.active) {
      // three lines through the voxel, along X, Y and Z, across the whole box
      const ends: [THREE.Vector3, THREE.Vector3][] = [
        [new THREE.Vector3(-0.5, c.at.y, c.at.z), new THREE.Vector3(0.5, c.at.y, c.at.z)],
        [new THREE.Vector3(c.at.x, -0.5, c.at.z), new THREE.Vector3(c.at.x, 0.5, c.at.z)],
        [new THREE.Vector3(c.at.x, c.at.y, -0.5), new THREE.Vector3(c.at.x, c.at.y, 0.5)],
      ];
      ends.forEach(([a, b], k) => {
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([a, b]),
          new THREE.LineBasicMaterial({
            color: AXIS[k],
            transparent: true,
            opacity: 0.55,
            depthTest: false,
          }),
        );
        line.renderOrder = 10;
        g.add(line);
      });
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
    // a line up to the top of the box, and the label there
    const top = new THREE.Vector3(c.at.x, 0.62, c.at.z);
    const stem = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([c.at, top]),
      new THREE.LineBasicMaterial({
        color: c.colour,
        transparent: true,
        opacity: 0.8 * fade,
        depthTest: false,
      }),
    );
    stem.renderOrder = 11;
    g.add(stem);
    const el = document.createElement('div');
    el.className = 'core-label' + (c.active ? ' active' : '');
    el.textContent = c.label;
    el.style.color = c.colour;
    el.dataset.coreId = String(c.id);
    const label = new CSS2DObject(el);
    label.position.copy(top);
    label.center.set(0.5, 1);
    g.add(label);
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
