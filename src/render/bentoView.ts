// bentoView.ts — the Bento box (Analysis → DATA VIEW → Bento box), as in the Unity viewer: one volume per run in a
// grid of cells, each run slid by its δ, over the timeline's steps (with the trail), the strongest value per voxel.
// Under each box: the run's name, κ and its δ. Hover = a faint frame round the cell, press = selected;
// drag left / right = κ down / up (one whole box = 10, in steps of 0.1): every run shears by it.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { VolumeView } from './volumeView';

export interface BentoCellInfo {
  name: string;
  colour: string;
  kappa: number;
  delta: number;
}

interface Cell {
  root: THREE.Group;
  view: VolumeView;
  label: CSS2DObject;
  frame: THREE.LineLoop;
  key: string;
  boxWidth: number;
  cw: number;
  ch: number;
}

const TOP_MARGIN = 0.07;
const BOTTOM_MARGIN = 0.2;

export class BentoView {
  readonly group = new THREE.Group();
  private readonly cells: Cell[] = [];
  private colours = { accent: '#ffd94d', text: '#ffffff' };

  /** The theme's colours (ui/theme.ts): the boxes and the frame round the hovered / chosen cell. */
  setTheme(accent: string, text: string): void {
    this.colours = { accent, text };
    this.cells.forEach((c) => {
      c.view.setOutline(accent);
      (c.frame.material as THREE.LineBasicMaterial).color.set(text);
    });
  }
  hover = -1;
  selected = -1;

  constructor(private readonly palette: string[]) {
    this.group.visible = false;
  }

  /** Lay out M cells over the screen area W × H (scene units, centred at `centre`, facing the camera). */
  layout(
    M: number,
    W: number,
    H: number,
    centre: THREE.Vector3,
    box: THREE.Vector3,
    turn: THREE.Quaternion,
    turnedBox: THREE.Vector3,
  ): void {
    while (this.cells.length < M) this.cells.push(this.makeCell());
    const cols = Math.ceil(Math.sqrt(M));
    const rows = Math.ceil(M / cols);
    const top = H * 0.5 - H * TOP_MARGIN;
    const bottom = -H * 0.5 + H * BOTTOM_MARGIN;
    const cw = W / cols;
    const ch = (top - bottom) / rows;
    this.group.position.copy(centre);
    this.cells.forEach((c, e) => {
      c.root.visible = e < M;
      c.label.element.style.display = e < M ? '' : 'none';
      if (e >= M) return;
      const col = e % cols;
      const row = Math.floor(e / cols);
      c.root.position.set(-W * 0.5 + (col + 0.5) * cw, top - (row + 0.5) * ch, 0);
      c.cw = cw;
      c.ch = ch;
      // the box: the data's proportions, fitted above the label band (the turned box has to fit the cell)
      const labelH = ch * 0.14;
      const bw = cw * 0.82;
      const bh = (ch - labelH) * 0.82;
      const s = Math.min(bw / Math.max(turnedBox.x, 1e-6), bh / Math.max(turnedBox.y, 1e-6));
      c.boxWidth = box.x * s;
      c.view.root.position.set(0, labelH * 0.5, 0);
      c.view.root.scale.setScalar(s);
      c.view.box.quaternion.copy(turn); // right-drag turns them all, on top of the offset
      c.label.position.set(0, -ch * 0.5 + labelH * 0.55, 0);
      // frame round the whole cell: hovered (faint) or selected (bright)
      const fw = cw * 0.48;
      const fh = ch * 0.49;
      c.frame.geometry.setFromPoints([
        new THREE.Vector3(-fw, -fh, 0),
        new THREE.Vector3(fw, -fh, 0),
        new THREE.Vector3(fw, fh, 0),
        new THREE.Vector3(-fw, fh, 0),
      ]);
      const on = e === this.selected || e === this.hover;
      c.frame.visible = on;
      const m = c.frame.material as THREE.LineBasicMaterial;
      m.opacity = e === this.selected ? 1 : 0.45;
    });
  }

  /** Cell e's values (recomputed by the caller only when its key changed) and its caption. */
  setCell(
    e: number,
    key: string,
    make: () => Float32Array,
    dims: number[],
    look: Parameters<VolumeView['setLook']>[0],
    info: BentoCellInfo,
  ): void {
    const c = this.cells[e];
    if (c.key !== key) {
      c.key = key;
      c.view.setValues(make(), dims[0], dims[1], dims[2]);
    }
    c.view.setLook(look);
    const ds =
      Math.abs(info.delta) < 0.005
        ? '0'
        : (info.delta > 0 ? '+' : '−') +
          (Math.abs(info.delta - Math.round(info.delta)) < 0.005
            ? Math.abs(Math.round(info.delta)).toString()
            : Math.abs(info.delta).toFixed(1));
    const el = c.label.element;
    el.classList.toggle('chosen', e === this.selected);
    el.replaceChildren(
      Object.assign(document.createElement('span'), {
        textContent: info.name,
        style: `color:${info.colour}`,
      }),
      Object.assign(document.createElement('span'), {
        className: 'quiet',
        textContent: `     κ ${info.kappa.toFixed(1)}   ·   δ ${ds}`,
      }),
    );
  }

  /** The run whose box the ray goes through (nearest), −1 = none. */
  under(ray: THREE.Ray): number {
    let best = -1;
    let bestK = Infinity;
    this.group.updateWorldMatrix(true, true);
    this.cells.forEach((c, e) => {
      if (!c.root.visible) return;
      const inv = new THREE.Matrix4().copy(c.view.box.matrixWorld).invert();
      const o = ray.origin.clone().applyMatrix4(inv);
      const d = ray.origin.clone().add(ray.direction).applyMatrix4(inv).sub(o);
      // the box's own unit cube, a little larger so thin boxes are easy to hit
      let t0 = 0;
      let t1 = Infinity;
      for (const a of ['x', 'y', 'z'] as const) {
        if (Math.abs(d[a]) < 1e-9) {
          if (o[a] < -0.6 || o[a] > 0.6) return;
          continue;
        }
        let ta = (-0.6 - o[a]) / d[a];
        let tb = (0.6 - o[a]) / d[a];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) return;
      }
      if (t0 < bestK) {
        bestK = t0;
        best = e;
      }
    });
    return best;
  }

  /** Where the ray meets the cells' plane, along its right (scene units), or null. */
  xOn(ray: THREE.Ray): number | null {
    const p = ray.intersectPlane(
      new THREE.Plane().setFromNormalAndCoplanarPoint(
        new THREE.Vector3(0, 0, 1),
        this.group.position,
      ),
      new THREE.Vector3(),
    );
    return p ? p.x : null;
  }

  boxWidth(e: number): number {
    return this.cells[e]?.boxWidth ?? 1;
  }

  private makeCell(): Cell {
    const root = new THREE.Group();
    const view = new VolumeView(this.colours.accent, this.palette);
    root.add(view.root);
    const el = document.createElement('div');
    el.className = 'bento-label';
    const label = new CSS2DObject(el);
    root.add(label);
    const frame = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: this.colours.text, transparent: true }),
    );
    root.add(frame);
    this.group.add(root);
    return { root, view, label, frame, key: '', boxWidth: 1, cw: 1, ch: 1 };
  }
}
