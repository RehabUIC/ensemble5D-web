// headcave.ts — HeadCAVE mode: head-coupled perspective and passive (row-interleaved) stereo, as the Unity
// HeadCAVE does on its three monitors (OffAxisProjection + RowInterleave3).
//
// The room: three screen rectangles, like the real monitors. The centre one is the part of the scene the
// normal camera shows at the distance of the volume; the left and right ones are hinged at its edges and
// turned toward the viewer by `angle` degrees (50.9 = 129.1° between monitors, as LeftPivot / RightPivot).
// A tab shows one of them (`monitor`). Each eye looks through that rectangle from where it is (off-axis
// projection), so when the head moves the picture shifts as through a real window.
// Stereo draws the scene once per eye; even pixel rows show the left eye, odd rows the right eye, which is how
// passive 3D monitors with polarised glasses split the two pictures.
import * as THREE from 'three';

const CSS_PX_M = 0.0254 / 96; // one CSS pixel is 1/96 inch

export type Monitor = 'center' | 'left' | 'right';

export class HeadCave {
  on = false;
  stereo = false;
  /** distance between the eyes, millimetres */
  eyeMM = 64;
  /** which monitor this tab shows */
  monitor: Monitor = 'center';
  /** how far the side monitors are turned toward the viewer, degrees (0 = flat) */
  angle = 50.9;
  /** the head in meters from the centre screen's middle (x right, y up, z toward the viewer), or null */
  head: THREE.Vector3 | null = null;

  private readonly home = new THREE.Vector3();
  private readonly homeQuat = new THREE.Quaternion();
  private readonly distance: number;
  private posed = false;
  private readonly eyes = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()];
  private targets: THREE.WebGLRenderTarget[] = [];
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly size = new THREE.Vector2();

  /** `target`: the point the camera looks at, on the centre screen */
  constructor(camera: THREE.PerspectiveCamera, target: THREE.Vector3) {
    this.home.copy(camera.position);
    this.homeQuat.copy(camera.quaternion);
    this.distance = camera.position.distanceTo(target);
    this.material = new THREE.ShaderMaterial({
      uniforms: { left: { value: null }, right: { value: null }, height: { value: 1 } },
      vertexShader:
        'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D left; uniform sampler2D right; uniform float height; varying vec2 vUv;
        void main(){
          float rowFromTop = height - 1.0 - floor(gl_FragCoord.y);
          gl_FragColor = mod(rowFromTop, 2.0) < 0.5 ? texture2D(left, vUv) : texture2D(right, vUv);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
  }

  /** half width and height of the centre screen at the volume's distance (scene units) */
  private half(camera: THREE.PerspectiveCamera): { w: number; h: number } {
    const h = this.distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    return { w: h * camera.aspect, h };
  }

  /** scene units per meter: the screen's width in the scene over its width on the desk */
  private unitsPerMeter(camera: THREE.PerspectiveCamera, cssWidth: number): number {
    return (2 * this.half(camera).w) / Math.max(cssWidth * CSS_PX_M, 1e-3);
  }

  /** this tab's monitor: bottom-left, bottom-right and top-left corners, in home-camera space */
  private corners(camera: THREE.PerspectiveCamera): [THREE.Vector3, THREE.Vector3, THREE.Vector3] {
    const { w, h } = this.half(camera);
    const D = this.distance;
    const a = THREE.MathUtils.degToRad(this.angle);
    const up = new THREE.Vector3(0, 2 * h, 0);
    if (this.monitor === 'right') {
      const pa = new THREE.Vector3(w, -h, -D); // the hinge
      const pb = pa
        .clone()
        .add(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(2 * w));
      return [pa, pb, pa.clone().add(up)];
    }
    if (this.monitor === 'left') {
      const pb = new THREE.Vector3(-w, -h, -D); // the hinge
      const pa = pb
        .clone()
        .add(new THREE.Vector3(-Math.cos(a), 0, Math.sin(a)).multiplyScalar(2 * w));
      return [pa, pb, pa.clone().add(up)];
    }
    const pa = new THREE.Vector3(-w, -h, -D);
    return [pa, new THREE.Vector3(w, -h, -D), pa.clone().add(up)];
  }

  /** a camera at eye `e` (home-camera space) looking through this tab's monitor (Kooima's off-axis frustum) */
  private place(
    cam: THREE.PerspectiveCamera,
    base: THREE.PerspectiveCamera,
    e: THREE.Vector3,
  ): void {
    const [pa, pb, pc] = this.corners(base);
    const vr = pb.clone().sub(pa).normalize();
    const vu = pc.clone().sub(pa).normalize();
    const vn = new THREE.Vector3().crossVectors(vr, vu).normalize(); // toward the viewer
    const va = pa.clone().sub(e);
    const vb = pb.clone().sub(e);
    const vc = pc.clone().sub(e);
    const d = Math.max(-va.dot(vn), 1e-3); // eye to the screen plane
    const n = base.near;
    const k = n / d;
    cam.near = n;
    cam.far = base.far;
    cam.projectionMatrix.makePerspective(
      vr.dot(va) * k,
      vr.dot(vb) * k,
      vu.dot(vc) * k,
      vu.dot(va) * k,
      n,
      base.far,
    );
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    // the camera faces the screen square-on: its axes are the screen's
    const basis = new THREE.Matrix4().makeBasis(vr, vu, vn);
    cam.quaternion.setFromRotationMatrix(basis).premultiply(this.homeQuat);
    cam.position.copy(e).applyQuaternion(this.homeQuat).add(this.home);
    cam.updateMatrixWorld(true);
  }

  /** where the eyes' middle is, in home-camera space */
  private centre(camera: THREE.PerspectiveCamera, cssWidth: number): THREE.Vector3 {
    if (!this.head) return new THREE.Vector3();
    const u = this.unitsPerMeter(camera, cssWidth);
    return new THREE.Vector3(this.head.x * u, this.head.y * u, -this.distance + this.head.z * u);
  }

  /** every frame, before picking: put the main camera at the head and on this monitor (or back home) */
  pose(camera: THREE.PerspectiveCamera, cssWidth: number): void {
    if (!this.on || (!this.head && this.monitor === 'center')) {
      if (this.posed) {
        camera.position.copy(this.home);
        camera.quaternion.copy(this.homeQuat);
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
        this.posed = false;
      }
      return;
    }
    this.place(camera, camera, this.centre(camera, cssWidth));
    this.posed = true;
  }

  /** draws the frame; false when the normal single picture should be drawn instead */
  draw(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ): boolean {
    if (!this.on || !this.stereo) return false;
    const cssWidth = renderer.domElement.clientWidth;
    const c = this.centre(camera, cssWidth);
    const half = ((this.eyeMM / 1000) * this.unitsPerMeter(camera, cssWidth)) / 2;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x));
    const h = Math.max(1, Math.floor(this.size.y));
    if (this.targets.length === 0 || this.targets[0].width !== w || this.targets[0].height !== h) {
      this.targets.forEach((t) => t.dispose());
      // half-float targets keep every colour exactly as it would land on the screen
      this.targets = [0, 1].map(() => {
        const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
        t.texture.colorSpace = THREE.SRGBColorSpace;
        return t;
      });
    }
    // the clear colour is written as it is (not converted like the materials): give it the screen's values
    const bg = scene.background;
    if (bg instanceof THREE.Color) scene.background = bg.clone().convertLinearToSRGB();
    this.eyes.forEach((eye, k) => {
      this.place(eye, camera, c.clone().add(new THREE.Vector3(k === 0 ? -half : half, 0, 0)));
      renderer.setRenderTarget(this.targets[k]);
      renderer.render(scene, eye);
    });
    scene.background = bg;
    renderer.setRenderTarget(null);
    this.material.uniforms.left.value = this.targets[0].texture;
    this.material.uniforms.right.value = this.targets[1].texture;
    this.material.uniforms.height.value = h;
    renderer.render(this.quadScene, this.quadCam);
    return true;
  }
}
