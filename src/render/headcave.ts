// headcave.ts — HeadCAVE mode on one screen: head-coupled perspective and passive (row-interleaved) stereo,
// as the Unity HeadCAVE does on its three monitors (OffAxisProjection + RowInterleave3).
//
// The screen is a window: its rectangle is the part of the scene the normal camera shows at the distance of
// the volume. Each eye looks through that same rectangle from where it is (off-axis projection), so when the
// head moves the picture shifts as through a real window, and the volume stays put on the screen plane.
// Stereo draws the scene once per eye; even pixel rows show the left eye, odd rows the right eye, which is how
// passive 3D monitors with polarised glasses split the two pictures.
import * as THREE from 'three';

const CSS_PX_M = 0.0254 / 96; // one CSS pixel is 1/96 inch

export class HeadCave {
  on = false;
  stereo = false;
  /** distance between the eyes, millimetres */
  eyeMM = 64;
  /** the head in meters from the screen's middle (x right, y up, z toward the viewer), or null */
  head: THREE.Vector3 | null = null;

  private readonly home = new THREE.Vector3();
  private readonly homeQuat = new THREE.Quaternion();
  private readonly distance: number;
  private posed = false;
  private readonly eyes = [new THREE.PerspectiveCamera(), new THREE.PerspectiveCamera()];
  private targets: THREE.WebGLRenderTarget[] = [];
  private readonly quad: THREE.Mesh;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly size = new THREE.Vector2();

  /** `target`: the point the camera looks at, on the screen plane */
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
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** scene units per meter: the screen's width in the scene over its width on the desk */
  private unitsPerMeter(camera: THREE.PerspectiveCamera, cssWidth: number): number {
    const r = this.screenRect(camera);
    return (2 * r.halfW) / Math.max(cssWidth * CSS_PX_M, 1e-3);
  }

  /** the screen rectangle in camera space at the screen distance (follows fov, aspect and the panel offset) */
  private screenRect(camera: THREE.PerspectiveCamera) {
    const n = camera.near;
    let top = (n * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / camera.zoom;
    let height = 2 * top;
    let width = camera.aspect * height;
    let left = -width / 2;
    const v = camera.view;
    if (v && v.enabled) {
      left += (v.offsetX * width) / v.fullWidth;
      top -= (v.offsetY * height) / v.fullHeight;
      width *= v.width / v.fullWidth;
      height *= v.height / v.fullHeight;
    }
    const k = this.distance / n;
    return {
      cx: (left + width / 2) * k,
      cy: (top - height / 2) * k,
      halfW: (width / 2) * k,
      halfH: (height / 2) * k,
    };
  }

  /** an eye at `e` (camera space, home camera = origin) looking through the screen: pose + off-axis frustum */
  private place(
    cam: THREE.PerspectiveCamera,
    base: THREE.PerspectiveCamera,
    e: THREE.Vector3,
  ): void {
    const r = this.screenRect(base);
    const d = Math.max(this.distance + e.z, 1e-3);
    const n = base.near;
    const s = n / d;
    cam.near = n;
    cam.far = base.far;
    cam.position.copy(e).applyQuaternion(this.homeQuat).add(this.home);
    cam.quaternion.copy(this.homeQuat);
    cam.projectionMatrix.makePerspective(
      (r.cx - r.halfW - e.x) * s,
      (r.cx + r.halfW - e.x) * s,
      (r.cy + r.halfH - e.y) * s,
      (r.cy - r.halfH - e.y) * s,
      n,
      base.far,
    );
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
  }

  /** where the eyes' middle is, in camera space (home camera = origin) */
  private centre(camera: THREE.PerspectiveCamera, cssWidth: number): THREE.Vector3 {
    if (!this.head) return new THREE.Vector3();
    const u = this.unitsPerMeter(camera, cssWidth);
    const r = this.screenRect(camera);
    return new THREE.Vector3(
      r.cx + this.head.x * u,
      r.cy + this.head.y * u,
      -this.distance + this.head.z * u,
    );
  }

  /** every frame, before picking: put the main camera at the head (or back home when off) */
  pose(camera: THREE.PerspectiveCamera, cssWidth: number): void {
    if (!this.on || !this.head) {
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
    // the camera may already sit at the head (pose); measure the eyes from the home camera's screen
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
