// ensembleScene.ts — what is in the 3D view and where, from the top down: the row of small volumes (the step
// chain) in a compact band under the top bar, the core tables, the big volume in the middle (with the picked-voxel
// markers, the direction arrows and the crop box) and the slice guides around it: one on each side, one under it.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { CROP_COLOUR, Handles } from './handles';
import { SliceGuide } from './sliceView';
import { VolumeView } from './volumeView';

const MAIN_SIZE = 0.85; // longest side of the big volume
const MAIN_HEIGHT = 0.45; // …and at most this tall, so the core tables above it and the slice guide under it fit
const MAIN_Y = -0.09; // the big volume's centre: its tables stand clear of the row above
// the row of small volumes, as heights in the view (the camera does not move): the top of its frames, just under
// the top bar; the space kept for the cards standing on the small volumes; the margins around a small volume
const ROW_TOP = 0.893;
const ROW_CARDS = 0.122;
const ROW_GAP = 0.008;
const ROW_FOOT = 0.013;
const SMALL_COLOUR = '#7fb2ff';

export interface Slot {
  view: VolumeView;
  /** a point just above the box: cards hang here */
  top: THREE.Object3D;
}

export class EnsembleScene {
  readonly main: VolumeView;
  /** where the big volume is moved to (wheel / middle-drag) */
  readonly mainOffset = new THREE.Vector3(0, MAIN_Y, 0);
  readonly slots: Slot[] = [];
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
    rect: { x0: number; x1: number; y0: number; y1: number };
    onClick?: () => void;
  }[] = [];
  private readonly mainTop = new THREE.Object3D();
  /** the floor grid: on the big volume's root, so it moves with it but does not turn */
  private readonly floor = new THREE.Group();
  private smallSize = 0.12;
  private mainSize = MAIN_SIZE;

  /** Size the big volume for the data's shape: longest side MAIN_SIZE, at most MAIN_HEIGHT tall. */
  fitMain(dims: [number, number, number]): void {
    const yShare = dims[1] / Math.max(...dims);
    this.mainSize = Math.min(MAIN_SIZE, MAIN_HEIGHT / yShare);
    this.main.root.scale.setScalar(this.mainSize);
  }
  private readonly glides = new Map<number, { from: number; to: number; t0: number; ms: number }>();
  private turn = new THREE.Quaternion();

  constructor(
    readonly scene: THREE.Scene,
    private readonly palette: string[],
  ) {
    this.main = new VolumeView('#ffd23f', palette); // the run colours, for colour by run
    scene.add(this.main.root);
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

  /** The height of the small volumes' centres: under their cards, which hang from the row's top. */
  private get rowY(): number {
    return ROW_TOP - ROW_CARDS - ROW_GAP - this.smallSize / 2;
  }

  /** The bottom and the top of the row (of its frames), and the middle between them. */
  private get rowBottom(): number {
    return this.rowY - this.smallSize / 2 - ROW_FOOT;
  }
  get rowMid(): number {
    return (ROW_TOP + this.rowBottom) / 2;
  }

  /**
   * Make n small volumes in a row, `pitch` apart (their cards are wider than they are); `gapAfter` = indexes after
   * which a wider gap goes (between routes); `tail` = the width kept right of the row (for the TF − MF card), so
   * the row and the card together stand in the middle.
   */
  layoutRow(n: number, size: number, gapAfter: number[] = [], pitch = 0.34, tail = 0): Slot[] {
    this.glides.clear();
    while (this.slots.length < n) {
      const view = new VolumeView(SMALL_COLOUR, this.palette);
      // drawn over a core table that reaches up into the row (several cores, the volume turned)
      view.root.traverse((o) => (o.renderOrder = 6));
      const top = new THREE.Object3D();
      view.root.add(top);
      this.scene.add(view.root);
      this.slots.push({ view, top });
    }
    this.smallSize = size;
    const step = pitch;
    const wider = 0.07;
    const width = (n - 1) * step + gapAfter.length * wider;
    let x = -(width + tail) / 2;
    this.slots.forEach((s, k) => {
      s.view.visible = k < n;
      if (k >= n) return;
      s.view.root.position.set(x, this.rowY, 0);
      s.view.root.scale.setScalar(size);
      s.top.position.set(0, 0.5 + ROW_GAP / size, 0); // the cards stand here (the slot's own units)
      x += step + (gapAfter.includes(k) ? wider : 0);
    });
    this.applyTurn();
    return this.slots.slice(0, n);
  }

  /** Slide slot k from x = `from` to x = `to` (the swap animation); call tick() every frame. */
  glide(k: number, from: number, to: number, seconds = 0.3): void {
    this.glides.set(k, { from, to, t0: performance.now(), ms: seconds * 1000 });
    this.slots[k].view.root.position.x = from;
  }

  /** Advance the animations (once per frame). */
  tick(): void {
    const now = performance.now();
    for (const [k, g] of this.glides) {
      const u = Math.min(1, (now - g.t0) / g.ms);
      const e = u * u * (3 - 2 * u); // smooth step, as Unity's SmoothStep
      this.slots[k].view.root.position.x = g.from + (g.to - g.from) * e;
      if (u >= 1) this.glides.delete(k);
    }
  }

  /**
   * A labelled frame around slots a..b (inclusive); `el` is the label element, `pad` how far the frame reaches
   * left and right of the end slots' centres (half a card and a margin).
   */
  setFrames(
    groups: { from: number; to: number; colour: string; el: HTMLElement; onClick?: () => void }[],
    pad = 0.17,
  ): void {
    this.frames.forEach((f) => {
      this.scene.remove(f.line);
      f.label.removeFromParent();
    });
    this.frames.length = 0;
    for (const g of groups) {
      const a = this.slots[g.from].view.root.position;
      const b = this.slots[g.to].view.root.position;
      const x0 = a.x - pad;
      const x1 = b.x + pad;
      // from just under the small volumes to just above the cards standing on them
      const y0 = this.rowBottom;
      const y1 = ROW_TOP;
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
      label.position.set((x0 + x1) / 2, y0, 0);
      this.scene.add(line);
      this.scene.add(label);
      this.frames.push({ line, label, rect: { x0, x1, y0, y1 }, onClick: g.onClick });
    }
  }

  /** Recolour the frames (in setFrames' order), e.g. to light the chosen route. */
  setFrameColours(colours: string[]): void {
    this.frames.forEach((f, k) => {
      if (colours[k]) (f.line.material as THREE.LineBasicMaterial).color.set(colours[k]);
    });
  }

  /** Show or hide the row of small volumes and its frames (the Bento box hides them). */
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
    const f = this.frames.find(
      (f) => hit.x >= f.rect.x0 && hit.x <= f.rect.x1 && hit.y >= f.rect.y0 && hit.y <= f.rect.y1,
    );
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

  /** Faint grid under the big volume. It stays level when the volume turns, a fixed depth reference. */
  setFloorGrid(box: THREE.Vector3): void {
    this.floor.clear();
    const half = Math.max(box.x, box.z) * 0.85; // a bit wider than the turning box
    this.floor.position.set(0, -box.y * 0.5 - box.y * 0.08, 0);
    const lines = 8;
    const pts: number[] = [];
    const cols: number[] = [];
    const c = new THREE.Color(0.55, 0.65, 0.8);
    // each line in two halves, faded out at its ends (alpha 0 → 0.28 → 0), as Unity's gradient
    const push = (a: THREE.Vector3, b: THREE.Vector3, fa: number, fb: number) => {
      pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
      cols.push(c.r * fa, c.g * fa, c.b * fa, c.r * fb, c.g * fb, c.b * fb);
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
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    // additive: a darker colour reads as a fainter line on the dark background
    const m = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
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
