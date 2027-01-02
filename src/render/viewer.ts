// viewer.ts — the 3D view: scene, one fixed camera, the renderer, and HTML labels that stick to 3D points.
// Unity terms: Scene = the Hierarchy, PerspectiveCamera = the Camera, WebGLRenderer = the Game view,
// the frame loop = Update(). The camera stays put (as in the Unity app); the volumes turn and move.
import * as THREE from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { HeadCave } from './headcave';

export interface Viewer {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  /** the element that receives mouse input (the canvas) */
  canvas: HTMLCanvasElement;
  /** HeadCAVE mode: head-coupled perspective and row-interleaved stereo */
  headcave: HeadCave;
  /** where the camera stands when the head is not tracked */
  home: THREE.Vector3;
  /** functions run every frame, before drawing */
  onFrame: Set<(dt: number) => void>;
  /** functions run when the view changes size */
  onResize: Set<() => void>;
  /** keep the picture centred in the part of the view not covered on the left and on the right (pixels) */
  setInsets: (left: number, right: number) => void;
  /** turns a 3D point into a position on the page (pixels inside the view) */
  toScreen: (p: THREE.Vector3) => { x: number; y: number; visible: boolean };
  dispose: () => void;
}

export function createViewer(container: HTMLElement): Viewer {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1d1f24');

  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
  camera.position.set(0, 0.05, 2.6);
  camera.lookAt(0, 0.05, 0);
  const home = camera.position.clone();
  const headcave = new HeadCave(camera, new THREE.Vector3(0, 0.05, 0));

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  container.appendChild(renderer.domElement);

  // HTML labels and cards placed at 3D points: crisp text at any size
  const labels = new CSS2DRenderer();
  labels.domElement.className = 'labels-layer';
  container.appendChild(labels.domElement);

  const onFrame = new Set<(dt: number) => void>();
  const onResize = new Set<() => void>();

  let inset = 0; // right − left
  const resize = () => {
    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    renderer.setSize(w, h);
    labels.setSize(w, h);
    camera.aspect = w / h;
    // shift the picture by half the difference of the covered widths, so it is centred in the free space
    camera.setViewOffset(w, h, inset / 2, 0, w, h);
    camera.updateProjectionMatrix();
    onResize.forEach((fn) => fn());
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    // the camera follows the head first, so picking and labels this frame use the same view
    headcave.pose(camera, container.clientWidth);
    onFrame.forEach((fn) => fn(dt));
    if (!headcave.draw(renderer, scene, camera)) renderer.render(scene, camera);
    labels.render(scene, camera);
  });

  const v = new THREE.Vector3();
  const toScreen = (p: THREE.Vector3) => {
    v.copy(p).project(camera);
    return {
      x: (v.x * 0.5 + 0.5) * container.clientWidth,
      y: (-v.y * 0.5 + 0.5) * container.clientHeight,
      visible: v.z < 1,
    };
  };

  return {
    scene,
    camera,
    renderer,
    headcave,
    home,
    canvas: renderer.domElement,
    onFrame,
    onResize,
    toScreen,
    setInsets: (left: number, right: number) => {
      if (right - left === inset) return;
      inset = right - left;
      resize();
    },
    dispose: () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
      labels.domElement.remove();
    },
  };
}
