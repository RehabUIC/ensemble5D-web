// input.ts — the mouse on the 3D view, as in the Unity viewer:
//   left click   pick the voxel under the mouse (the active core moves there)
//   right-drag   turn the volumes (Y axis; X and Y with "X and Y axis")
//   wheel        move the big volume nearer / farther
//   middle-drag  move the big volume
import * as THREE from 'three';

export interface InputHandlers {
  pick: (ndc: THREE.Vector2) => void;
  turn: (dYaw: number, dPitch: number) => void;
  move: (dx: number, dy: number, dz: number) => void;
}

export function attachInput(canvas: HTMLCanvasElement, on: InputHandlers): () => void {
  let button = -1;
  let lastX = 0;
  let lastY = 0;
  let travelled = 0;

  const ndcOf = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1,
    );
  };

  const down = (e: PointerEvent) => {
    button = e.button;
    lastX = e.clientX;
    lastY = e.clientY;
    travelled = 0;
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 1) e.preventDefault();
  };
  const move = (e: PointerEvent) => {
    if (button < 0) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    travelled += Math.abs(dx) + Math.abs(dy);
    if (button === 2) on.turn(dx * 0.4, dy * 0.4);
    if (button === 1) on.move(dx * 0.0025, -dy * 0.0025, 0);
    if (button === 0 && travelled > 2) on.pick(ndcOf(e)); // dragging with the left button moves the pick
  };
  const up = (e: PointerEvent) => {
    if (button === 0 && travelled <= 2) on.pick(ndcOf(e));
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
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', menu);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('contextmenu', menu);
  };
}
