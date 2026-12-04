// ensembleScene.ts — what is in the 3D view and where: the big volume in the middle, the row of small
// volumes under it (the step chain), the picked-voxel markers (cores), direction arrows and the crop box.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { VolumeView } from './volumeView';

const MAIN_SIZE = 0.85; // longest side of the big volume
const ROW_Y = -0.6; // height of the small volumes' row
const SMALL_COLOUR = '#7fb2ff';

export interface Slot {
  view: VolumeView;
  /** a point just above the box: cards hang here */
  top: THREE.Object3D;
}

export class EnsembleScene {
  readonly main = new VolumeView('#ffd23f');
  /** where the big volume is moved to (wheel / middle-drag) */
  readonly mainOffset = new THREE.Vector3(0, -0.07, 0);
  readonly slots: Slot[] = [];
  readonly picks = new THREE.Group();
  readonly arrows = new THREE.Group();
  readonly cropBox: THREE.LineSegments;
  /** frames drawn around groups of slots (the MEMBER FIRST / TIME FIRST routes) */
  private readonly frames: {
    line: THREE.LineLoop;
    label: CSS2DObject;
    rect: { x0: number; x1: number; y0: number; y1: number };
    onClick?: () => void;
  }[] = [];
  private readonly mainTop = new THREE.Object3D();
  private smallSize = 0.24;
  private turn = new THREE.Quaternion();

  constructor(
    readonly scene: THREE.Scene,
    private readonly palette: string[],
  ) {
    scene.add(this.main.root);
    this.main.root.position.copy(this.mainOffset);
    this.main.root.scale.setScalar(MAIN_SIZE);
    this.main.box.add(this.picks, this.arrows);
    this.cropBox = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: '#ff9f43' }),
    );
    this.cropBox.visible = false;
    this.main.box.add(this.cropBox);
    this.mainTop.position.set(0, 0.62, 0);
    this.main.root.add(this.mainTop);
  }

  /** The anchor above the big volume (for its caption). */
  get mainAnchor(): THREE.Object3D {
    return this.mainTop;
  }

  /** Make n small volumes in a row, `gapAfter` = indexes after which a wider gap goes (between routes). */
  layoutRow(n: number, size: number, gapAfter: number[] = [], spacing = 2.1): Slot[] {
    while (this.slots.length < n) {
      const view = new VolumeView(SMALL_COLOUR, this.palette);
      const top = new THREE.Object3D();
      view.root.add(top);
      this.scene.add(view.root);
      this.slots.push({ view, top });
    }
    this.smallSize = size;
    const step = size * spacing;
    const extra = gapAfter.length * size * 0.45;
    const width = (n - 1) * step + extra;
    // a long row (the analytical view) sits a little right, clear of the run cards
    let x = -width / 2 + (n > 5 ? size * 0.4 : 0);
    this.slots.forEach((s, k) => {
      s.view.visible = k < n;
      if (k >= n) return;
      s.view.root.position.set(x, ROW_Y, 0);
      s.view.root.scale.setScalar(size);
      s.top.position.set(0, 0.42 + 0.06 / size, 0);
      x += step + (gapAfter.includes(k) ? size * 0.45 : 0);
    });
    this.applyTurn();
    return this.slots.slice(0, n);
  }

  /** A labelled frame around slots a..b (inclusive); `el` is the label element. */
  setFrames(
    groups: { from: number; to: number; colour: string; el: HTMLElement; onClick?: () => void }[],
  ): void {
    this.frames.forEach((f) => {
      this.scene.remove(f.line);
      f.label.removeFromParent();
    });
    this.frames.length = 0;
    for (const g of groups) {
      const a = this.slots[g.from].view.root.position;
      const b = this.slots[g.to].view.root.position;
      const s = this.smallSize;
      const x0 = a.x - s * 1.0;
      const x1 = b.x + s * 1.0;
      const y0 = ROW_Y - s * 0.7;
      const y1 = ROW_Y + s * 1.5;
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

  resetMain(): void {
    this.mainOffset.set(0, -0.07, 0);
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
