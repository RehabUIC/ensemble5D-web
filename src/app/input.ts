// input.ts — the mouse on the 3D view, as in the Unity viewer:
//   left button  press / drag / release go to the picker (cores, arrows, crop handles, frames); hover lights handles
//   right-drag   turn the volumes (Y axis; X and Y with "X and Y axis")
//   wheel        move the big volume nearer / farther
//   middle-drag  move the big volume
import * as THREE from 'three';

export interface InputHandlers {
  press: (ndc: THREE.Vector2) => void;
  drag: (ndc: THREE.Vector2) => void;
  release: () => void;
  hover: (ndc: THREE.Vector2) => void;
  turn: (dYaw: number, dPitch: number) => void;
  move: (dx: number, dy: number, dz: number) => void;
}

export function attachInput(canvas: HTMLCanvasElement, on: InputHandlers): () => void {
  let button = -1;
  let lastX = 0;
  let lastY = 0;
  let pressX = 0;
  let pressY = 0;

  const ndcOf = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
  };

  const down = (e: PointerEvent) => {
    button = e.button;
    lastX = pressX = e.clientX;
    lastY = pressY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 1) e.preventDefault();
    if (e.button === 0) on.press(ndcOf(e));
  };
  const move = (e: PointerEvent) => {
    if (button < 0) return on.hover(ndcOf(e));
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (button === 2) on.turn(-dx * 0.4, -dy * 0.4); // inverted: drag right turns the other way
    if (button === 1) on.move(dx * 0.0025, -dy * 0.0025, 0);
    // a drag follows the mouse once it has moved half a pixel (as Unity's 0.25 px²)
    if (button === 0 && Math.hypot(e.clientX - pressX, e.clientY - pressY) > 0.5) on.drag(ndcOf(e));
  };
  const up = () => {
    if (button === 0) on.release();
    button = -1;
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    on.move(0, 0, -Math.sign(e.deltaY) * 0.12);
  };
  const menu = (e: Event) => e.preventDefault();

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', menu);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('contextmenu', menu);
  };
}
