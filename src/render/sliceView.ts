// sliceView.ts — the slice guides: three flat cuts of the big volume through the activated core's voxel, standing
// around the volume while the core can be moved. They show where the core is inside the volume, which the 3D
// picture alone does not (its depth):
//   left   sagittal: the cut across X (the red arrow moves through these cuts), the volume seen from its left
//   right  coronal:  the cut across Z (the blue arrow), the volume seen from the front
//   under  axial:    the cut across Y (the green arrow), the volume seen from above (what is farther is higher)
// A crosshair on each cut marks the voxel: each line runs along one arrow's axis and has that arrow's colour, a
// small square in the core's colour is the voxel itself. Press or drag on a cut: the core goes there.
// The cuts are drawn from the volume's own texture and colour settings, so they always follow the volume. A cut
// shows the voxels' own values (the ones a core's table reads), blended between voxel centres.
// They stand on the volume's root: they move with the volume but do not turn with it.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { AXIS_COLOURS } from './handles';
import { localRay } from './rays';
import {
  boxToSlice,
  dataAxisDirs,
  sliceLayout,
  slicePlanes,
  sliceToBox,
  type PanelPlace,
  type SlicePlane,
  type SliceRoom,
} from './slicePlanes';
import type { CutUniforms } from './volumeView';

/** the cut the guides show */
export interface SliceCut {
  /** the core's voxel: its centre in box space (−0.5..0.5) and its index along x, y, z */
  at: THREE.Vector3;
  voxel: [number, number, number];
  dims: [number, number, number];
  /** the core's colour (the square on the voxel) */
  colour: string;
}

// the visual axis (0 X red, 1 Y green, 2 Z blue) each cut is made across: its frame has that arrow's colour
const SAGITTAL_ACROSS = 0;
const CORONAL_ACROSS = 2;
const AXIAL_ACROSS = 1;
const GAP = 0.03; // between the turning volume and a panel (of the volume's longest side)
const AXIS_NAMES = ['x', 'y', 'z'];

const sliceVertex = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The colour of a value as in the volume (volumeShader.ts: windowed, onRange, colormap), without its opacity: a
// cut shows every value it holds; nothing (0, or outside the value window) is the panel's dark ground.
// The value window is applied to each voxel, then the voxels are blended: a cut shows no values that no voxel holds
// (the volume blends first, which draws a bright shell where a windowed region ends).
// The frame, the crosshair and the voxel's square are drawn here too, in screen pixels, each with a dark edge so
// it reads on any colour.
const sliceFragment = /* glsl */ `
precision highp float;
precision highp sampler3D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler3D uVolume;
uniform sampler2D uColormap;
uniform float uVMin, uVMax;
uniform float uWinLo, uWinHi;
uniform vec3 uCropLo, uCropHi;
uniform vec3 uOrigin, uAcross, uUp;   // texture coordinates of the panel's corner and its two sides
uniform vec2 uCross;                  // the voxel's centre on the panel (0..1)
uniform vec2 uVoxel;                  // half a voxel on the panel (0..1)
uniform vec3 uColAcross, uColUp;      // the crosshair's line across the panel, and the one up it
uniform vec3 uColFrame, uColMark;
uniform float uAlpha;

const vec3 GROUND = vec3(0.055, 0.06, 0.078);

// one voxel's value, through the value window
float voxel(ivec3 i, ivec3 size) {
  float v = texelFetch(uVolume, clamp(i, ivec3(0), size - 1), 0).r;
  return (v < uWinLo || v > uWinHi) ? 0.0 : v;
}
// 1 on a line's core (about 1.5 px wide) / on the line and its dark edge; x: the distance from it in pixels
float core(float x) { return 1.0 - smoothstep(0.4, 1.1, x); }
float edge(float x) { return 1.0 - smoothstep(1.1, 2.4, x); }

void main() {
  vec3 p = uOrigin + vUv.x * uAcross + vUv.y * uUp;
  vec3 o = p - 0.5;
  // a little slack: a core on the crop's face still shows its cut
  bool shown = all(greaterThanEqual(o, uCropLo - 1e-4)) && all(lessThanEqual(o, uCropHi + 1e-4));

  // the windowed voxels around this point, blended (across the cut the point is a voxel's centre: f = 0 there)
  ivec3 size = textureSize(uVolume, 0);
  vec3 c = p * vec3(size) - 0.5;
  vec3 c0 = floor(c + 1e-4);
  vec3 f = clamp(c - c0, 0.0, 1.0);
  ivec3 i = ivec3(c0);
  float v = mix(
    mix(mix(voxel(i, size), voxel(i + ivec3(1, 0, 0), size), f.x),
        mix(voxel(i + ivec3(0, 1, 0), size), voxel(i + ivec3(1, 1, 0), size), f.x), f.y),
    mix(mix(voxel(i + ivec3(0, 0, 1), size), voxel(i + ivec3(1, 0, 1), size), f.x),
        mix(voxel(i + ivec3(0, 1, 1), size), voxel(i + ivec3(1, 1, 1), size), f.x), f.y),
    f.z);
  float n = clamp((v - uVMin) / max(uVMax - uVMin, 1e-6), 0.0, 1.0);
  vec3 col = texture(uColormap, vec2((n * 255.0 + 0.5) / 256.0, 0.5)).rgb;
  col = mix(GROUND, col, smoothstep(0.0, 0.03, n));
  if (!shown) col = GROUND * 0.5;     // cut away by the crop box

  vec2 px = max(fwidth(vUv), vec2(1e-6));        // one screen pixel on the panel
  vec2 d = abs(vUv - uCross) / px;               // from the voxel's centre, in pixels
  vec2 m = max(uVoxel / px, vec2(4.5));          // the voxel's square: its size, at least 9 px
  // the crosshair: each line stops short of the square
  vec2 open = step(m + 3.0, d);
  float across = open.x * core(d.y), up = open.y * core(d.x);
  // the square's outline
  float q = abs(max(d.x - m.x, d.y - m.y));
  // the frame
  vec2 b = min(vUv, 1.0 - vUv) / px;
  float rim = min(b.x, b.y);

  float dark = max(max(open.x * edge(d.y), open.y * edge(d.x)), edge(q));
  col = mix(col, vec3(0.0), 0.65 * dark);
  col = mix(col, uColAcross, across);
  col = mix(col, uColUp, up);
  col = mix(col, uColMark, core(q));
  col = mix(col, uColFrame, 1.0 - smoothstep(1.0, 1.8, rim));
  fragColor = vec4(col, uAlpha);
}
`;

/** A colour as the numbers a shader writes to the screen (sRGB, as the colour map's). */
const screenColour = (css: string) => {
  const c = new THREE.Color(css).convertLinearToSRGB();
  return new THREE.Vector3(c.r, c.g, c.b);
};

/** One cut: its picture (with the frame, the crosshair and the voxel's square) and its label. */
class Panel {
  /** the panel's centre */
  readonly root = new THREE.Group();
  /** the panel's size (root units) */
  w = 1;
  h = 1;
  private readonly material: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh;
  private readonly label: CSS2DObject;

  /** `across`, `up`: the visual axes (0 X, 1 Y, 2 Z) along the panel's sides; `normal`: the one it cuts across */
  constructor(
    cut: CutUniforms,
    private readonly name: string,
    normal: number,
    across: number,
    up: number,
  ) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: sliceVertex,
      fragmentShader: sliceFragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...cut, // the volume's own uniforms (shared objects)
        uOrigin: { value: new THREE.Vector3() },
        uAcross: { value: new THREE.Vector3(1, 0, 0) },
        uUp: { value: new THREE.Vector3(0, 1, 0) },
        uCross: { value: new THREE.Vector2(0.5, 0.5) },
        uVoxel: { value: new THREE.Vector2() },
        // the crosshair's line along an axis has that axis' colour (as the lines through the voxel in the volume)
        uColAcross: { value: screenColour(AXIS_COLOURS[across]) },
        uColUp: { value: screenColour(AXIS_COLOURS[up]) },
        uColFrame: { value: screenColour(AXIS_COLOURS[normal]) },
        uColMark: { value: new THREE.Vector3(1, 1, 1) },
        uAlpha: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = 30;

    const el = document.createElement('div');
    el.className = 'slice-label';
    el.style.color = AXIS_COLOURS[normal];
    this.label = new CSS2DObject(el);
    this.label.center.set(0, 1); // its bottom-left corner on the panel's top-left corner

    this.root.add(this.mesh, this.label);
  }

  place({ x, y, w, h }: PanelPlace): void {
    this.w = w;
    this.h = h;
    this.root.position.set(x, y, 0);
    this.mesh.scale.set(w, h, 1);
    this.label.position.set(-w / 2, h / 2 + 0.008, 0);
  }

  /** The cut `plane` through `cut.at`, and the crosshair there. */
  setCut(plane: SlicePlane, cut: SliceCut): void {
    const u = this.material.uniforms;
    const axis = (k: number) => new THREE.Vector3().setComponent(k, 1);
    // texture coordinates: 0..1 along each data axis; a side running against its axis starts from 1
    (u.uAcross.value as THREE.Vector3).copy(axis(plane.h)).multiplyScalar(plane.hs);
    (u.uUp.value as THREE.Vector3).copy(axis(plane.v)).multiplyScalar(plane.vs);
    (u.uOrigin.value as THREE.Vector3)
      .set(0, 0, 0)
      .setComponent(plane.n, cut.at.getComponent(plane.n) + 0.5)
      .setComponent(plane.h, plane.hs > 0 ? 0 : 1)
      .setComponent(plane.v, plane.vs > 0 ? 0 : 1);
    const p = boxToSlice(plane, cut.at);
    (u.uCross.value as THREE.Vector2).set(p.u, p.v);
    (u.uVoxel.value as THREE.Vector2).set(0.5 / cut.dims[plane.h], 0.5 / cut.dims[plane.v]);
    (u.uColMark.value as THREE.Vector3).copy(screenColour(cut.colour));

    const text = `${this.name} · ${AXIS_NAMES[plane.n]} ${cut.voxel[plane.n]}`;
    if (this.label.element.textContent !== text) this.label.element.textContent = text;
  }

  setAlpha(a: number): void {
    this.material.uniforms.uAlpha.value = a;
    this.label.element.style.opacity = String(a);
  }
}

/**
 * The guides' cuts as planes of the volume (for their outlines inside it): the data axis each is made across, and
 * its frame's colour. `boxScale`: the volume's box scale; `offset`: the initial offset.
 */
export function sliceCuts(
  boxScale: THREE.Vector3,
  offset: THREE.Quaternion,
): { axis: number; colour: string }[] {
  const { sagittal, coronal, axial } = slicePlanes(dataAxisDirs(boxScale, offset));
  return [
    { axis: sagittal.n, colour: AXIS_COLOURS[SAGITTAL_ACROSS] },
    { axis: coronal.n, colour: AXIS_COLOURS[CORONAL_ACROSS] },
    { axis: axial.n, colour: AXIS_COLOURS[AXIAL_ACROSS] },
  ];
}

export class SliceGuide {
  /** on the big volume's root */
  readonly group = new THREE.Group();
  private readonly panels: Panel[];
  private planes: SlicePlane[] = [];
  private at = new THREE.Vector3();
  private alpha = 0;
  private grabbed = -1;
  private key = '';

  constructor(cut: CutUniforms) {
    // the sagittal panel has Z across it and Y up it, the coronal X and Y, the axial X and Z
    this.panels = [
      new Panel(cut, 'sagittal', SAGITTAL_ACROSS, CORONAL_ACROSS, AXIAL_ACROSS),
      new Panel(cut, 'coronal', CORONAL_ACROSS, SAGITTAL_ACROSS, AXIAL_ACROSS),
      new Panel(cut, 'axial', AXIAL_ACROSS, SAGITTAL_ACROSS, CORONAL_ACROSS),
    ];
    this.group.add(...this.panels.map((p) => p.root));
    this.group.visible = false;
  }

  /**
   * Place the panels beside the volume and cut it at the core's voxel.
   * `box`: the volume's box (its scale is the data's shape); `offset`: the initial offset;
   * `room`: how far the free part of the view reaches from the volume's centre, each way (root units).
   */
  update(box: THREE.Object3D, offset: THREE.Quaternion, room: SliceRoom, cut: SliceCut): void {
    const key = JSON.stringify([
      box.scale.toArray(),
      offset.toArray(),
      room,
      cut.voxel,
      cut.dims,
      cut.colour,
    ]);
    if (key === this.key) return;
    this.key = key;
    const { sagittal, coronal, axial } = slicePlanes(dataAxisDirs(box.scale, offset));
    this.planes = [sagittal, coronal, axial];
    this.at.copy(cut.at);
    const ext = (b: number) => Math.abs(box.scale.getComponent(b));
    // the volume turns about the upright axis: the side panels stand clear of the circle it sweeps
    const beside = 0.5 * Math.hypot(ext(sagittal.n), ext(coronal.n)) * 1.08 + GAP;
    // its base looks a little lower than it is (the near edge, in perspective)
    const below = 0.5 * ext(axial.n) * 1.1 + 0.012;
    const size = (p: SlicePlane): [number, number] => [ext(p.h), ext(p.v)];
    const places = sliceLayout(
      { sagittal: size(sagittal), coronal: size(coronal), axial: size(axial) },
      beside,
      below,
      room,
    );
    [places.sagittal, places.coronal, places.axial].forEach((place, i) => {
      this.panels[i].place(place);
      this.panels[i].setCut(this.planes[i], cut);
    });
  }

  /** 0 = hidden … 1 = fully shown. */
  setAlpha(a: number): void {
    this.alpha = a;
    this.group.visible = a > 0.01;
    this.panels.forEach((p) => p.setAlpha(a));
  }

  /** Where the ray meets panel k: (u, v), 0..1 inside it. */
  private pointOn(ray: THREE.Ray, k: number): { u: number; v: number } | null {
    this.group.updateWorldMatrix(true, false);
    const { o, d } = localRay(ray, this.group);
    if (Math.abs(d.z) < 1e-9) return null;
    const t = -o.z / d.z;
    if (t <= 0) return null;
    const p = this.panels[k];
    return {
      u: (o.x + d.x * t - p.root.position.x) / p.w + 0.5,
      v: (o.y + d.y * t - p.root.position.y) / p.h + 0.5,
    };
  }

  /** The panel under the ray (−1: none, or the guides are hidden). */
  under(ray: THREE.Ray): number {
    if (this.alpha < 0.5 || this.planes.length === 0) return -1;
    return this.panels.findIndex((_, k) => {
      const p = this.pointOn(ray, k);
      return !!p && p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1;
    });
  }

  /** A press: the volume point (box space) under the ray on a cut, which is then held; null when it misses. */
  press(ray: THREE.Ray): THREE.Vector3 | null {
    this.grabbed = this.under(ray);
    return this.drag(ray);
  }

  /** While dragging: the volume point under the ray on the held cut (the cut's edge once the mouse leaves it). */
  drag(ray: THREE.Ray): THREE.Vector3 | null {
    if (this.grabbed < 0) return null;
    const p = this.pointOn(ray, this.grabbed);
    if (!p) return null;
    const c = (x: number) => Math.min(1, Math.max(0, x));
    return sliceToBox(this.planes[this.grabbed], c(p.u), c(p.v), this.at);
  }

  release(): void {
    this.grabbed = -1;
  }
}
