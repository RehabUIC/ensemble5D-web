// tableView.ts — a core's table in the 3D scene, as the Unity viewer's (FollowVolume / UpdatePickLink):
//   it stands above the big volume like world-space UI and keeps facing the viewer (unlike Unity's, it does not
//   turn with the volume), at the depth the picked voxel has before the mouse turn; with several cores the tables
//   stand side by side and glide to their places.
//   A curve leaves the picked voxel upwards and meets the table's floor in a ring. The curve is a line among the
//   volume's data: the data in front of it covers it (VolumeView.lineAmong).
//   While any run is slid (δ ≠ 0), the raw table (values before the slide) stands behind, a little up and right.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { TableLayout, TablePainter } from '../ui/tablePainter';
import type { VolumeView } from './volumeView';

export class TableView {
  /** the table's space (Unity's plotRoot): on the volume's root, not turned */
  readonly root = new THREE.Group();
  private readonly texture: THREE.CanvasTexture;
  private readonly plane: THREE.Mesh;
  private readonly rawCanvas = document.createElement('canvas');
  private readonly rawTexture: THREE.CanvasTexture;
  private readonly rawPlane: THREE.Mesh;
  private readonly link: THREE.Line;
  private readonly ring: THREE.LineLoop;
  readonly kappa: CSS2DObject;
  /** sideways offset from the volume's centre (glides to its target) */
  offsetX = 0;
  targetX = 0;
  /** the table's floor height and depth (scene units, table space) */
  floorY = 0;
  wallZ = 0;

  constructor(
    readonly painter: TablePainter,
    kappaCard: HTMLElement,
    /** the volume the link's voxel is in */
    volume: VolumeView,
  ) {
    this.texture = new THREE.CanvasTexture(painter.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.plane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.plane.renderOrder = 5;
    this.rawTexture = new THREE.CanvasTexture(this.rawCanvas);
    this.rawTexture.colorSpace = THREE.SRGBColorSpace;
    this.rawTexture.anisotropy = 8;
    this.rawPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: this.rawTexture, side: THREE.DoubleSide }),
    );
    this.rawPlane.renderOrder = 4;
    this.rawPlane.visible = false;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(41 * 3), 3));
    lg.setAttribute('aColour', new THREE.Float32BufferAttribute(new Float32Array(41 * 4), 4));
    this.link = volume.lineAmong(lg);
    this.link.renderOrder = 12;
    this.ring = new THREE.LineLoop(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ transparent: true, depthTest: false }),
    );
    this.ring.renderOrder = 12;
    this.kappa = new CSS2DObject(kappaCard);
    this.kappa.center.set(0.5, 0.5);
    this.root.add(this.rawPlane, this.plane, this.link, this.ring, this.kappa);
  }

  /** After the painter painted: place the picture (and the raw table) at the table's floor and depth. */
  place(
    L: TableLayout,
    raw: { shown: boolean; depth: number; shiftX: number; shiftY: number },
    timeFirst: boolean,
  ): void {
    this.texture.needsUpdate = true;
    const w = L.xMax - L.xMin;
    const h = L.yMax - L.yMin;
    this.plane.scale.set(w, h, 1);
    this.plane.position.set((L.xMin + L.xMax) / 2, this.floorY + (L.yMin + L.yMax) / 2, this.wallZ);
    this.rawPlane.visible = raw.shown;
    if (raw.shown) {
      this.rawTexture.needsUpdate = true;
      this.rawPlane.scale.set(L.W, L.WH, 1);
      // behind = away from the camera (−z here); never in the same plane (it would flicker)
      this.rawPlane.position.set(
        raw.shiftX,
        this.floorY + L.WH / 2 + raw.shiftY,
        this.wallZ - Math.max(raw.depth, 0.0006),
      );
    }
    // the κ control stands left of "runs" (Unity: 46 UI px further left), 156 × 30 UI px
    const pad = L.pad;
    const hdr = L.WH + (timeFirst ? 0 : L.rowGap + L.rowH); // over the strip (member first) or the grid
    this.kappa.position.set(
      -L.W / 2 - pad - (46 + 78) * 0.0015 * L.W,
      this.floorY + hdr + pad * 0.5 + 15 * 0.0015 * L.W,
      this.wallZ,
    );
  }
  get rawCanvasEl(): HTMLCanvasElement {
    return this.rawCanvas;
  }

  /** The link from the voxel (table space) up to the table's floor, and the ring there. */
  setLink(voxel: THREE.Vector3, halfVoxel: number, W: number, colour: string): number {
    const top = new THREE.Vector3(
      THREE.MathUtils.clamp(voxel.x, -W * 0.45, W * 0.45),
      this.floorY,
      this.wallZ, // the table's own depth: the voxel's changes as the volume turns
    );
    const a0 = voxel.clone().add(new THREE.Vector3(0, halfVoxel, 0));
    const lift = Math.max(top.y - a0.y, 1e-4) * 0.55;
    const a1 = a0.clone().add(new THREE.Vector3(0, lift, 0));
    const a2 = top.clone().sub(new THREE.Vector3(0, lift, 0));
    const pos = this.link.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.link.geometry.getAttribute('aColour') as THREE.BufferAttribute;
    const c = new THREE.Color(colour).convertLinearToSRGB(); // as shown: the link's shader writes it as it is
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      const w = 1 - u;
      const p = a0
        .clone()
        .multiplyScalar(w * w * w)
        .addScaledVector(a1, 3 * w * w * u)
        .addScaledVector(a2, 3 * w * u * u)
        .addScaledVector(top, u * u * u);
      pos.setXYZ(i, p.x, p.y, p.z);
      // bright at both ends, fainter in the middle (0.95 → 0.35 → 0.95)
      col.setXYZW(i, c.r, c.g, c.b, 0.95 - 0.6 * (1 - Math.abs(u - 0.5) * 2));
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    const r = W * 0.018;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      pts.push(new THREE.Vector3(top.x + Math.cos(a) * r, top.y + 0.0005, top.z + Math.sin(a) * r));
    }
    this.ring.geometry.setFromPoints(pts);
    (this.ring.material as THREE.LineBasicMaterial).color.set(colour);
    return top.x;
  }

  /** Where the ray meets the table's wall (table space x, y relative to the floor), or null. */
  wallPoint(ray: THREE.Ray): THREE.Vector2 | null {
    this.root.updateWorldMatrix(true, false);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const o = ray.origin.clone().applyMatrix4(inv);
    const d = ray.origin.clone().add(ray.direction).applyMatrix4(inv).sub(o);
    if (Math.abs(d.z) < 1e-9) return null;
    const k = (this.wallZ - o.z) / d.z;
    if (k <= 0) return null;
    const q = o.addScaledVector(d, k);
    return new THREE.Vector2(q.x, q.y - this.floorY);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.kappa.element.remove();
    this.texture.dispose();
    this.rawTexture.dispose();
    this.plane.geometry.dispose();
    this.rawPlane.geometry.dispose();
    this.link.geometry.dispose();
    (this.link.material as THREE.Material).dispose();
    this.ring.geometry.dispose();
  }
}
