// ensembleScene.ts — what is in the 3D view and where: the column of small volumes (the step chain) down the left
// side, each with its card beside it; the big volume in the middle (with the picked-voxel markers, the direction
// arrows and the crop box), the core tables above it and the slice guides around it: one on each side, one under.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { CROP_COLOUR, Handles } from './handles';
import { SliceGuide } from './sliceView';
import { VolumeView } from './volumeView';

const MAIN_SIZE = 1.0; // longest side of the big volume
const MAIN_HEIGHT = 0.53; // …and at most this tall, so the core tables above it and the slice guide under it fit
const MAIN_Y = 0.02; // the big volume's centre: its tables stand clear of the top bar
// the column of small volumes. Heights in the view (the camera does not move): its top, just under the top bar.
// The cards are HTML, so their sizes and the margins around them are in pixels (turned into view units on layout).
const COL_TOP = 0.893;
const VIEW_BOTTOM = -0.896; // the view's lower edge at the column's depth
const COL_FOOT_PX = 160; // kept free under the column: the timeline and the TF − MF card
const CARD_W_PX = 170; // a step card (.card.step in style.css)
const CARD_H_PX = 66;
const CARD_GAP_PX = 8; // between a small volume and its card
const COL_PAD_PX = 10; // left and right of a slot, inside the column
const SLOT_GAP_PX = 12; // between two slots
const GROUP_GAP_PX = 36; // more, before a framed group: the frame's label sits on its top edge
const FRAME_TOP_PX = 20; // a frame reaches this far above its first slot (under its label) …
const FRAME_FOOT_PX = 8; // … and this far under its last

export interface Slot {
  view: VolumeView;
  /** a point just right of the box: the slot's card stands here */
  card: THREE.Object3D;
}

export class EnsembleScene {
  readonly main: VolumeView;
  /** where the big volume is moved to (wheel / middle-drag) */
  readonly mainOffset = new THREE.Vector3(0, MAIN_Y, 0);
  readonly slots: Slot[] = [];
  /** the step chain: the small volumes, their cards and frames; x = 0 is the column's left edge (the app places it) */
  readonly chain = new THREE.Group();
  readonly picks = new THREE.Group();
  readonly arrows = new THREE.Group();
  readonly cropBox: THREE.LineSegments;
  /** the arrows and crop handles (on the root: uniform scale) */
  readonly handles = new Handles();
  /** the flat cuts through the activated core, beside the big volume (on the root: they do not turn) */
  readonly slices: SliceGuide;
  /** frames drawn around groups of slots (the MEMBER FIRST / TIME FIRST routes) */
  private readonly frames: {
    line: THREE.LineLoop;
    label: CSS2DObject;
    rect: { y0: number; y1: number };
    onClick?: () => void;
  }[] = [];
  private readonly mainTop = new THREE.Object3D();
  /** the floor grid: on the big volume's root, so it moves with it but does not turn */
  private readonly floor = new THREE.Group();
  /** the column's last layout: a slot's height, the view units per pixel, its width and its lower end */
  private slotH = 0.12;
  private perPx = 0.0019;
  private colWidth = 0.5;
  private colBottom = 0;
  private mainSize = MAIN_SIZE;

  /** Size the big volume for the data's shape: longest side MAIN_SIZE, at most MAIN_HEIGHT tall. */
  fitMain(dims: [number, number, number]): void {
    const yShare = dims[1] / Math.max(...dims);
    this.mainSize = Math.min(MAIN_SIZE, MAIN_HEIGHT / yShare);
    this.main.root.scale.setScalar(this.mainSize);
  }
  /** the theme's colours: the small volumes' boxes and the floor grid */
  private smallColour = '#7fb2ff';
  private gridColour: [number, number, number] = [0.55, 0.65, 0.8];
  private gridBox: THREE.Vector3 | null = null;
  private readonly glides = new Map<number, { from: number; to: number; t0: number; ms: number }>();
  private turn = new THREE.Quaternion();

  constructor(
    readonly scene: THREE.Scene,
    private readonly palette: string[],
  ) {
    this.main = new VolumeView('#ffd23f', palette); // the run colours, for colour by run
    scene.add(this.main.root, this.chain);
    this.main.root.position.copy(this.mainOffset);
    this.main.root.scale.setScalar(this.mainSize);
    this.main.box.add(this.picks, this.arrows);
    this.cropBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: CROP_COLOUR }),
    );
    this.cropBox.visible = false;
    this.main.box.add(this.cropBox);
    this.mainTop.position.set(0, 0.62, 0);
    this.main.root.add(this.mainTop);
    this.slices = new SliceGuide(this.main.cutUniforms);
    this.main.root.add(this.floor, this.handles.group, this.slices.group);
  }

  /** The anchor above the big volume (for its caption). */
  get mainAnchor(): THREE.Object3D {
    return this.mainTop;
  }

  /** The column's width, and the height of its lower end (the TF − MF card hangs there). */
  get columnWidth(): number {
    return this.colWidth;
  }
  get columnBottom(): number {
    return this.colBottom;
  }

  /**
   * Make n small volumes in a column, each with its card on its right; `gapAfter` = indexes after which a wider
   * gap goes (a framed group starts); `perPx` = view units per pixel (the cards' sizes are in pixels). The small
   * volumes shrink if the column would not fit in the view's height.
   */
  layoutColumn(n: number, size: number, gapAfter: number[], perPx: number): Slot[] {
    this.glides.clear();
    while (this.slots.length < n) {
      const view = new VolumeView(this.smallColour, this.palette);
      const card = new THREE.Object3D();
      view.root.add(card);
      this.chain.add(view.root);
      this.slots.push({ view, card });
    }
    const gaps = gapAfter.filter((k) => k < n - 1).length;
    const fixedPx = (n - 1) * SLOT_GAP_PX + gaps * GROUP_GAP_PX + FRAME_FOOT_PX + COL_FOOT_PX;
    const room = COL_TOP - VIEW_BOTTOM - fixedPx * perPx;
    size = Math.max(0.05, Math.min(size, room / n));
    this.perPx = perPx;
    this.slotH = Math.max(size, CARD_H_PX * perPx);
    this.colWidth = size + (2 * COL_PAD_PX + CARD_GAP_PX + CARD_W_PX) * perPx;
    const x = COL_PAD_PX * perPx + size / 2;
    let y = COL_TOP - this.slotH / 2;
    this.slots.forEach((s, k) => {
      s.view.visible = k < n;
      if (k >= n) return;
      s.view.root.position.set(x, y, 0);
      s.view.root.scale.setScalar(size);
      s.card.position.set(0.5 + (CARD_GAP_PX * perPx) / size, 0, 0); // the slot's own units
      this.colBottom = y - this.slotH / 2 - FRAME_FOOT_PX * perPx;
      y -= this.slotH + (SLOT_GAP_PX + (gapAfter.includes(k) ? GROUP_GAP_PX : 0)) * perPx;
    });
    this.applyTurn();
    return this.slots.slice(0, n);
  }

  /** Slide slot k from y = `from` to y = `to` (the swap animation); call tick() every frame. */
  glide(k: number, from: number, to: number, seconds = 0.3): void {
    this.glides.set(k, { from, to, t0: performance.now(), ms: seconds * 1000 });
    this.slots[k].view.root.position.y = from;
  }

  /** Advance the animations (once per frame). */
  tick(): void {
    const now = performance.now();
    for (const [k, g] of this.glides) {
      const u = Math.min(1, (now - g.t0) / g.ms);
      const e = u * u * (3 - 2 * u); // smooth step, as Unity's SmoothStep
      this.slots[k].view.root.position.y = g.from + (g.to - g.from) * e;
      if (u >= 1) this.glides.delete(k);
    }
  }

  /** A labelled frame around slots a..b (inclusive), as wide as the column; `el` is the label, on its top edge. */
  setFrames(
    groups: { from: number; to: number; colour: string; el: HTMLElement; onClick?: () => void }[],
  ): void {
    this.frames.forEach((f) => {
      f.line.removeFromParent();
      f.label.removeFromParent();
    });
    this.frames.length = 0;
    for (const g of groups) {
      const x0 = 0;
      const x1 = this.colWidth;
      const y1 = this.slots[g.from].view.root.position.y + this.slotH / 2 + FRAME_TOP_PX * this.perPx;
      const y0 = this.slots[g.to].view.root.position.y - this.slotH / 2 - FRAME_FOOT_PX * this.perPx;
      const pts = [
        new THREE.Vector3(x0, y0, 0),
        new THREE.Vector3(x1, y0, 0),
        new THREE.Vector3(x1, y1, 0),
        new THREE.Vector3(x0, y1, 0),
      ];
      const line = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: g.colour }),
      );
      const label = new CSS2DObject(g.el);
      label.position.set((x0 + x1) / 2, y1, 0);
      this.chain.add(line, label);
      this.frames.push({ line, label, rect: { y0, y1 }, onClick: g.onClick });
    }
  }

  /** Recolour the frames (in setFrames' order), e.g. to light the chosen route. */
  setFrameColours(colours: string[]): void {
    this.frames.forEach((f, k) => {
      if (colours[k]) (f.line.material as THREE.LineBasicMaterial).color.set(colours[k]);
    });
  }

  /** Show or hide the column of small volumes and its frames (the Bento box hides them). */
  setChainVisible(on: boolean, n: number): void {
    this.slots.forEach((s, k) => (s.view.visible = on && k < n));
    this.frames.forEach((f) => (f.line.visible = on));
  }

  /** The frame under a screen point (frames lie flat in the plane z = 0), if any. */
  frameAt(ndc: THREE.Vector2, camera: THREE.Camera): (() => void) | undefined {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    const hit = ray.ray.intersectPlane(
      new THREE.Plane(new THREE.Vector3(0, 0, 1), 0),
      new THREE.Vector3(),
    );
    if (!hit) return undefined;
    const x = hit.x - this.chain.position.x;
    if (x < 0 || x > this.colWidth) return undefined;
    const f = this.frames.find((f) => hit.y >= f.rect.y0 && hit.y <= f.rect.y1);
    return f?.onClick;
  }

  /** Turn of every volume: mouse yaw / pitch on top of the initial offset (degrees). */
  setTurn(yaw: number, pitch: number, initial: { x: number; y: number; z: number }): void {
    const d = THREE.MathUtils.degToRad;
    const mouse = new THREE.Quaternion()
      .setFromEuler(new THREE.Euler(d(pitch), 0, 0))
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, d(yaw), 0)));
    const off = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(d(initial.x), d(initial.y), d(initial.z)),
    );
    this.turn = mouse.multiply(off);
    this.applyTurn();
  }

  private applyTurn(): void {
    this.main.box.quaternion.copy(this.turn);
    this.slots.forEach((s) => s.view.box.quaternion.copy(this.turn));
  }

  /** Move the big volume (wheel: z, middle-drag: x and y). */
  moveMain(dx: number, dy: number, dz: number): void {
    this.mainOffset.x += dx;
    this.mainOffset.y += dy;
    this.mainOffset.z = THREE.MathUtils.clamp(this.mainOffset.z + dz, -3, 1.6);
    this.main.root.position.copy(this.mainOffset);
  }

  resetScale(): void {
    this.main.root.scale.setScalar(this.mainSize);
  }

  /** The theme's colours (ui/theme.ts): the big volume's box, the small volumes' boxes, the floor grid. */
  setTheme(t: { accent: string; outline: string; grid: [number, number, number] }): void {
    this.main.setOutline(t.accent);
    this.smallColour = t.outline;
    this.slots.forEach((s) => s.view.setOutline(t.outline));
    this.gridColour = t.grid;
    if (this.gridBox) this.setFloorGrid(this.gridBox);
  }

  /** Faint grid under the big volume. It stays level when the volume turns, a fixed depth reference. */
  setFloorGrid(box: THREE.Vector3): void {
    this.gridBox = box;
    this.floor.clear();
    const half = Math.max(box.x, box.z) * 0.85; // a bit wider than the turning box
    this.floor.position.set(0, -box.y * 0.5 - box.y * 0.08, 0);
    const lines = 8;
    const pts: number[] = [];
    const cols: number[] = [];
    const [r, gr, b] = this.gridColour;
    // each line in two halves, faded out at its ends (alpha 0 → 0.28 → 0), as Unity's gradient
    const push = (p: THREE.Vector3, q: THREE.Vector3, fa: number, fb: number) => {
      pts.push(p.x, p.y, p.z, q.x, q.y, q.z);
      cols.push(r, gr, b, fa, r, gr, b, fb);
    };
    for (let k = 0; k <= lines; k++) {
      const v = -half + (2 * half * k) / lines;
      const o = new THREE.Vector3();
      push(new THREE.Vector3(-half, 0, v), o.set(0, 0, v).clone(), 0, 0.28);
      push(new THREE.Vector3(0, 0, v), new THREE.Vector3(half, 0, v), 0.28, 0);
      push(new THREE.Vector3(v, 0, -half), new THREE.Vector3(v, 0, 0), 0, 0.28);
      push(new THREE.Vector3(v, 0, 0), new THREE.Vector3(v, 0, half), 0.28, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 4));
    // the fade is in the colours' alpha, so the grid reads on a dark and on a light background
    const m = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    });
    this.floor.add(new THREE.LineSegments(g, m));
  }

  resetMain(): void {
    this.mainOffset.set(0, MAIN_Y, 0);
    this.main.root.position.copy(this.mainOffset);
  }

  /** Object-space point (−0.5..0.5) of a voxel centre. */
  static voxelLocal(v: [number, number, number], dims: [number, number, number]): THREE.Vector3 {
    return new THREE.Vector3(
      (v[0] + 0.5) / dims[0] - 0.5,
      (v[1] + 0.5) / dims[1] - 0.5,
      (v[2] + 0.5) / dims[2] - 0.5,
    );
  }
}
