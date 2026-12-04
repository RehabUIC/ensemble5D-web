// dock.ts — movable windows for the core tables (the Unity viewer's dock windows).
// A window sits in the dock column until you drag it by its title bar; then it stays where you drop it.
import { h } from './dom';

export interface DockWindow {
  root: HTMLElement;
  body: HTMLElement;
  setTitle: (text: string, colour: string) => void;
  setActive: (on: boolean) => void;
}

export function createWindow(
  dock: HTMLElement,
  onClose: () => void,
  onFocus: () => void,
): DockWindow {
  const name = h('span', { class: 'name' });
  const close = h('button', { class: 'btn small', title: 'Delete this core' }, '✕');
  const bar = h('div', { class: 'bar' }, name, h('span', { class: 'grow' }), close);
  const body = h('div', {});
  const root = h('div', { class: 'window' }, bar, body);
  dock.append(root);
  close.addEventListener('click', (e) => {
    e.stopPropagation();
    onClose();
  });
  root.addEventListener('pointerdown', onFocus);

  // drag by the title bar
  let start: { x: number; y: number; left: number; top: number } | null = null;
  bar.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const r = root.getBoundingClientRect();
    if (root.parentElement === dock) {
      document.body.append(root);
      root.style.position = 'absolute';
      root.style.zIndex = '8';
    }
    root.style.left = `${r.left}px`;
    root.style.top = `${r.top}px`;
    start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    bar.setPointerCapture(e.pointerId);
  });
  bar.addEventListener('pointermove', (e) => {
    if (!start) return;
    root.style.left = `${start.left + e.clientX - start.x}px`;
    root.style.top = `${start.top + e.clientY - start.y}px`;
  });
  bar.addEventListener('pointerup', () => (start = null));
  bar.addEventListener('dblclick', () => {
    // double-click: back into the dock
    dock.append(root);
    root.style.position = '';
    root.style.left = '';
    root.style.top = '';
  });

  return {
    root,
    body,
    setTitle(text, colour) {
      name.textContent = text;
      name.style.color = colour;
      root.style.setProperty('--wc', colour);
    },
    setActive(on) {
      root.classList.toggle('active', on);
    },
  };
}
