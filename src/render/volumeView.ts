// volumeView.ts — one volume on screen: a box drawn with the ray-marching shader, plus its outline.
// The big volume, the small statistic volumes and the step volumes are all VolumeViews.
import * as THREE from 'three';
import { LUT_SIZE, colormapBytes, type ColormapName } from './colormaps';
import { lineFragment, lineVertex, volumeFragment, volumeVertex } from './volumeShader';

export interface VolumeLook {
  style: number; // 0 composite, 1 MIP, 2 isosurface, 3 shells
  colorBy: number; // 0 value, 1 run, 2 time
  colormap: ColormapName;
  colormapReversed: boolean;
  /** the colour range: the values at the colour map's start and end */
  vMin: number;
  vMax: number;
  winLo: number;
  winHi: number;
  // the opacity transfer function (see transfer.ts)
  opacity: number;
  opacityFrom: number;
  opacityTo: number;
  opacityGamma: number;
  valueOpaque: number;
  edge: number;
  silhouette: number;
  // lighting
  shading: number;
  ambient: number;
  diffuse: number;
  specular: number;
  shininess: number;
  /** towards the key light, world space */
  light: [number, number, number];
  depthFade: number;
  // sampling
  /** samples per voxel */
  rate: number;
  jitter: boolean;
  cubic: boolean;
  level: number;
  keyMin: number;
  keyMax: number;
}

/** What a flat cut of a volume reads: its values, colour map and range, value window and crop box. */
export type CutUniforms = Record<
  'uVolume' | 'uColormap' | 'uVMin' | 'uVMax' | 'uWinLo' | 'uWinHi' | 'uCropLo' | 'uCropHi',
  THREE.IUniform
>;

const STYLE_NAMES = ['composite', 'mip', 'iso', 'shells'] as const;
export const styleIndex = (s: string): number => Math.max(0, STYLE_NAMES.indexOf(s as never));

// one texture per colour map, shared by every volume
const mapTextures = new Map<string, THREE.DataTexture>();
function colormapTexture(name: ColormapName, reversed: boolean): THREE.DataTexture {
  const key = `${name}|${reversed}`;
  let t = mapTextures.get(key);
  if (!t) {
    t = new THREE.DataTexture(colormapBytes(name, reversed), LUT_SIZE, 1, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    mapTextures.set(key, t);
  }
  return t;
}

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
  /** the arrays now in the textures: the same array again is not uploaded again */
  private shownValues: Float32Array | null = null;
  private shownKeys: Float32Array | null = null;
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
        uColormap: { value: colormapTexture('viridis', false) },
        uVMin: { value: 0 },
        uVMax: { value: 1 },
        uWinLo: { value: -1e9 },
        uWinHi: { value: 1e9 },
        uMode: { value: 0 },
        uDensity: { value: 1 },
        uRamp: { value: new THREE.Vector2(0, 1) },
        uGamma: { value: 1 },
        uValueOpaque: { value: 0 },
        uEdge: { value: 0 },
        uSilhouette: { value: 0 },
        uShading: { value: 0.75 },
        uMaterial: { value: new THREE.Vector4(0.45, 0.7, 0.35, 32) },
        uLightDir: { value: new THREE.Vector3(-0.4467, 0.7444, 0.4963) },
        uDepthFade: { value: 0.3 },
        uRate: { value: 2 },
        uJitter: { value: 1 },
        uCubic: { value: 0 },
        uLevel: { value: 0.5 },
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
      this.shownValues = null;
    }
    if (values === this.shownValues) return; // already there (a turn or a look change, not new values)
    this.shownValues = values;
    fillHalf(this.texture, values);
  }

  /** Which run / time step each shown value came from (for colouring by run or time). */
  setKeys(keys: Float32Array): void {
    const [X, Y, Z] = this.dims;
    if (!this.keys || this.keys.image.width !== X) {
      this.keys?.dispose();
      this.keys = make3D(X, Y, Z, THREE.NearestFilter);
      this.material.uniforms.uKeys.value = this.keys;
      this.shownKeys = null;
    }
    if (keys === this.shownKeys) return;
    this.shownKeys = keys;
    fillHalf(this.keys, keys, -1);
  }

  setLook(l: Partial<VolumeLook>): void {
    const u = this.material.uniforms;
    if (l.style !== undefined) u.uMode.value = l.style;
    if (l.colorBy !== undefined) u.uColorBy.value = l.colorBy;
    if (l.colormap !== undefined)
      u.uColormap.value = colormapTexture(l.colormap, l.colormapReversed ?? false);
    if (l.vMin !== undefined) u.uVMin.value = l.vMin;
    if (l.vMax !== undefined) u.uVMax.value = Math.max(l.vMax, 1e-6);
    if (l.winLo !== undefined) u.uWinLo.value = l.winLo;
    if (l.winHi !== undefined) u.uWinHi.value = l.winHi;
    if (l.opacity !== undefined) u.uDensity.value = l.opacity;
    if (l.opacityFrom !== undefined && l.opacityTo !== undefined)
      u.uRamp.value.set(l.opacityFrom, Math.max(l.opacityTo, l.opacityFrom + 1e-3));
    if (l.opacityGamma !== undefined) u.uGamma.value = l.opacityGamma;
    if (l.valueOpaque !== undefined) u.uValueOpaque.value = l.valueOpaque;
    if (l.edge !== undefined) u.uEdge.value = l.edge;
    if (l.silhouette !== undefined) u.uSilhouette.value = l.silhouette;
    if (l.shading !== undefined) u.uShading.value = l.shading;
    if (
      l.ambient !== undefined &&
      l.diffuse !== undefined &&
      l.specular !== undefined &&
      l.shininess !== undefined
    )
      u.uMaterial.value.set(l.ambient, l.diffuse, l.specular, Math.max(l.shininess, 1));
    if (l.light !== undefined) u.uLightDir.value.set(...l.light).normalize();
    if (l.depthFade !== undefined) u.uDepthFade.value = l.depthFade;
    if (l.rate !== undefined) u.uRate.value = l.rate;
    if (l.jitter !== undefined) u.uJitter.value = l.jitter ? 1 : 0;
    if (l.cubic !== undefined) u.uCubic.value = l.cubic ? 1 : 0;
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

  /**
   * The uniforms a flat cut of this volume needs (sliceView.ts). They are this volume's own objects, not copies:
   * a material using them follows the volume's values and look by itself.
   */
  get cutUniforms(): CutUniforms {
    const u = this.material.uniforms;
    return {
      uVolume: u.uVolume,
      uColormap: u.uColormap,
      uVMin: u.uVMin,
      uVMax: u.uVMax,
      uWinLo: u.uWinLo,
      uWinHi: u.uWinHi,
      uCropLo: u.uCropLo,
      uCropHi: u.uCropHi,
    };
  }

  /**
   * A line among this volume's data: the data in front of each of its points covers it, as much as it is opaque
   * there (the line is drawn under the volume marched from the viewer to that point). The line may stand anywhere
   * in the scene. Its geometry needs `position` and `aColour` (r, g, b as shown, and the opacity) per point.
   */
  lineAmong(geometry: THREE.BufferGeometry): THREE.Line {
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: lineVertex,
      fragmentShader: lineFragment,
      transparent: true,
      depthTest: false, // the volume writes no depth: what covers the line is worked out in the shader
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, // premultiplied, as the volume
      blendDst: THREE.OneMinusSrcAlphaFactor,
      // the volume's own uniform objects (the line follows its values and look), and the line's three
      uniforms: {
        ...this.material.uniforms,
        uWorldToVolume: { value: new THREE.Matrix4() },
        uClipToVolume: { value: new THREE.Matrix4() },
        uCamVolume: { value: new THREE.Vector3() },
        uViewport: { value: new THREE.Vector4() },
      },
    });
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    line.onBeforeRender = (renderer, _scene, camera) => {
      const u = material.uniforms;
      const toVolume = (u.uWorldToVolume.value as THREE.Matrix4)
        .copy(this.mesh.matrixWorld)
        .invert();
      (u.uClipToVolume.value as THREE.Matrix4)
        .multiplyMatrices(toVolume, camera.matrixWorld)
        .multiply(camera.projectionMatrixInverse);
      (u.uCamVolume.value as THREE.Vector3)
        .setFromMatrixPosition(camera.matrixWorld)
        .applyMatrix4(toVolume);
      renderer.getCurrentViewport(u.uViewport.value as THREE.Vector4);
      // the volume sets these when it is drawn; here too, should the line ever be drawn first
      u.uObjToWorldDir.value.setFromMatrix4(this.mesh.matrixWorld);
      u.uNormalToWorld.value.getNormalMatrix(this.mesh.matrixWorld);
    };
    return line;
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
