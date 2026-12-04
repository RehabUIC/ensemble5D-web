// viewer.ts — the 3D view: scene, camera, renderer, mouse controls and the frame loop.
// Unity terms: Scene = the Hierarchy, PerspectiveCamera = the Camera, WebGLRenderer = the Game view,
// the frame loop = Update().
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/** What the rest of the app can use from the 3D view. */
export interface Viewer {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Stops the frame loop and frees the GPU memory (call it if the view is removed). */
  dispose: () => void;
}

/** Puts a 3D view into `container` (a <div> on the page) and starts drawing it every frame. */
export function createViewer(container: HTMLElement): Viewer {
  // 1. The scene: everything that will be drawn.
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1d1f24');

  // 2. The camera: 45° field of view, looking at the centre from the front and a bit above.
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  camera.position.set(1.6, 1.2, 2.2);

  // 3. The renderer: draws the scene into a <canvas> element, which we add to the page.
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio); // sharp on high-resolution screens
  container.appendChild(renderer.domElement);

  // 4. Mouse controls: left-drag turns around the target, wheel zooms, right-drag pans.
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; // a little glide after you let go

  // Keep the picture the size of its container, also when the window changes size.
  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  // 5. The frame loop: runs about 60 times a second, like Update().
  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    scene,
    camera,
    dispose: () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
