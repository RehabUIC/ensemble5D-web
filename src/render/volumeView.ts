// volumeView.ts — one volume on screen: a box drawn with the ray-marching shader, plus its outline.
// The big volume, the small statistic volumes and the step volumes are all VolumeViews.
import * as THREE from 'three';
import { volumeFragment, volumeVertex } from './volumeShader';

export interface VolumeLook {
  style: number; // 0 glow, 1 enhanced, 2 solid, 3 surface
  colorBy: number; // 0 value, 1 run, 2 time
  opacity: number;
  vMin: number;
  vMax: number;
  winLo: number;
  winHi: number;
  steps: number;
  shading: number;
  depthFade: number;
  valueOpaque: number;
  level: number;
  keyMin: number;
  keyMax: number;
}

const STYLE_NAMES = ['glow', 'enhanced', 'solid', 'surface'] as const;
export const styleIndex = (s: string): number => Math.max(0, STYLE_NAMES.indexOf(s as never));

export class VolumeView {
  /** move / turn / scale this to place the volume */
  readonly root = new THREE.Group();
  /** the box that holds the data, scaled to the data's shape (longest side = 1) */
  readonly box = new THREE.Group();
  private readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly outline: THREE.LineSegments;
  private texture: THREE.Data3DTexture | null = null;
  private keys: THREE.Data3DTexture | null = null;
  private dims: [number, number, number] = [1, 1, 1];

  constructor(outlineColor = '#ffd23f', palette: string[] = []) {
    const pal = Array.from({ length: 10 }, (_, k) => new THREE.Color(palette[k] ?? '#ffffff'));
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: volumeVertex,
      fragmentShader: volumeFragment,
      side: THREE.BackSide, // the back faces: it also works with the camera inside the box
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, // the shader returns premultiplied colour
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uVolume: { value: null },
        uKeys: { value: null },
        uVMin: { value: 0 },
        uVMax: { value: 1 },
        uWinLo: { value: -1e9 },
        uWinHi: { value: 1e9 },
        uOpacity: { value: 1 },
        uAlphaCurve: { value: 1.6 },
        uSteps: { value: 128 },
        uShading: { value: 0.75 },
        uDepthFade: { value: 0.45 },
        uJitter: { value: 1 },
        uStyle: { value: 0 },
        uLevel: { value: 0.5 },
        uValueOpaque: { value: 0 },
        uCropLo: { value: new THREE.Vector3(-0.5, -0.5, -0.5) },
        uCropHi: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uTexel: { value: new THREE.Vector3(1, 1, 1) },
        uColorBy: { value: 0 },
        uKeyMin: { value: 0 },
        uKeyMax: { value: 0 },
        uPalette: { value: pal },
        uNormalToWorld: { value: new THREE.Matrix3() },
        uObjToWorldDir: { value: new THREE.Matrix3() },
      },
    });
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.onBeforeRender = () => {
      const m = this.mesh.matrixWorld;
      this.material.uniforms.uObjToWorldDir.value.setFromMatrix4(m);
      this.material.uniforms.uNormalToWorld.value.getNormalMatrix(m);
    };
    this.outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: outlineColor, transparent: true, opacity: 0.9 }),
    );
    this.box.add(this.mesh, this.outline);
    this.root.add(this.box);
  }

  /** New values for the volume (X × Y × Z, x fastest). NaN is shown as empty. */
  setValues(values: Float32Array, X: number, Y: number, Z: number): void {
    if (!this.texture || this.dims[0] !== X || this.dims[1] !== Y || this.dims[2] !== Z) {
      this.texture?.dispose();
      this.texture = make3D(X, Y, Z, THREE.LinearFilter);
      this.dims = [X, Y, Z];
      const longest = Math.max(X, Y, Z);
      // the data's z axis points away from the viewer, as in Unity (whose camera looks along +z): a mirror in z
      this.box.scale.set(X / longest, Y / longest, -Z / longest);
      this.material.uniforms.uTexel.value.set(1 / X, 1 / Y, 1 / Z);
      this.material.uniforms.uVolume.value = this.texture;
    }
    fillHalf(this.texture, values);
  }

  /** Which run / time step each shown value came from (for colouring by run or time). */
  setKeys(keys: Float32Array): void {
    const [X, Y, Z] = this.dims;
    if (!this.keys || this.keys.image.width !== X) {
      this.keys?.dispose();
      this.keys = make3D(X, Y, Z, THREE.NearestFilter);
      this.material.uniforms.uKeys.value = this.keys;
    }
    fillHalf(this.keys, keys, -1);
  }

  setLook(l: Partial<VolumeLook>): void {
    const u = this.material.uniforms;
    if (l.style !== undefined) u.uStyle.value = l.style;
    if (l.colorBy !== undefined) u.uColorBy.value = l.colorBy;
    if (l.opacity !== undefined) u.uOpacity.value = l.opacity;
    if (l.vMin !== undefined) u.uVMin.value = l.vMin;
    if (l.vMax !== undefined) u.uVMax.value = Math.max(l.vMax, 1e-6);
    if (l.winLo !== undefined) u.uWinLo.value = l.winLo;
    if (l.winHi !== undefined) u.uWinHi.value = l.winHi;
    if (l.steps !== undefined) u.uSteps.value = l.steps;
    if (l.shading !== undefined) u.uShading.value = l.shading;
    if (l.depthFade !== undefined) u.uDepthFade.value = l.depthFade;
    if (l.valueOpaque !== undefined) u.uValueOpaque.value = l.valueOpaque;
    if (l.level !== undefined) u.uLevel.value = l.level;
    if (l.keyMin !== undefined) u.uKeyMin.value = l.keyMin;
    if (l.keyMax !== undefined) u.uKeyMax.value = l.keyMax;
  }

  /** Crop box as shares 0..1 of each axis. */
  setCrop(c: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }): void {
    this.material.uniforms.uCropLo.value.set(c.x0 - 0.5, c.y0 - 0.5, c.z0 - 0.5);
    this.material.uniforms.uCropHi.value.set(c.x1 - 0.5, c.y1 - 0.5, c.z1 - 0.5);
  }

  setOutline(color: string, opacity = 0.9): void {
    const m = this.outline.material as THREE.LineBasicMaterial;
    m.color.set(color);
    m.opacity = opacity;
  }

  set visible(v: boolean) {
    this.root.visible = v;
  }
  get visible(): boolean {
    return this.root.visible;
  }

  /** the mesh, for mouse picking */
  get pickMesh(): THREE.Mesh {
    return this.mesh;
  }

  dispose(): void {
    this.texture?.dispose();
    this.keys?.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

function make3D(
  X: number,
  Y: number,
  Z: number,
  filter: THREE.MagnificationTextureFilter,
): THREE.Data3DTexture {
  const t = new THREE.Data3DTexture(new Uint16Array(X * Y * Z), X, Y, Z);
  t.format = THREE.RedFormat;
  t.type = THREE.HalfFloatType; // 16-bit floats: always smooth-filtered by WebGL 2
  t.minFilter = filter;
  t.magFilter = filter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1;
  return t;
}

function fillHalf(t: THREE.Data3DTexture, values: Float32Array, missing = 0): void {
  const dst = t.image.data as Uint16Array;
  for (let i = 0; i < dst.length; i++) {
    const v = values[i];
    dst[i] = THREE.DataUtils.toHalfFloat(Number.isNaN(v) ? missing : v);
  }
  t.needsUpdate = true;
}
