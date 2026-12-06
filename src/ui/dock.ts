// dock.ts — a flat copy of a core's table in a window on the screen (the Unity viewer's dock windows).
// Double-click a core (its voxel or its table) to open one. Drag the title bar to move it, drag any corner to
// resize it (the picture keeps its proportions, the opposite corner stays put), ✕ closes the window (the core stays).
import { h } from './dom';

const BAR = 30;
const MARGIN = 6;
export const DOCK_WIDTH = 860; // the picture's width at scale 1 (UI pixels)
const MIN_SCALE = 0.3;
const MAX_SCALE = 3;

export interface DockWindow {
  root: HTMLElement;
  /** copy the table's picture (call when it changes) */
  show: (src: HTMLCanvasElement) => void;
  setTitle: (text: string, colour: string) => void;
  close: () => void;
}

let opened = 0;

export function createDockWindow(onClose: () => void): DockWindow {
  const title = h('span', { class: 'name' });
  const x = h('button', { class: 'btn small', title: 'Close this window (the core stays)' }, 'X');
  const bar = h('div', { class: 'bar' }, title, h('span', { class: 'grow' }), x);
  const pic = h('canvas', {});
  const grips = [0, 1, 2, 3].map((k) => h('div', { class: `grip g${k}` }));
  const root = h('div', { class: 'dockwin' }, bar, pic, ...grips);
  document.body.append(root);
  // cascade: each new one a little lower and right
  const k = (opened++ % 6) * 34;
  root.style.left = `${12 + k}px`;
  root.style.top = `${52 + k}px`;
  let scale = 1;
  let aspect = 3;
  let colour = '#ffffff';
  let last: HTMLCanvasElement | null = null;

  const size = () => {
    const pw = DOCK_WIDTH * scale;
    const ph = pw / Math.max(aspect, 0.1);
    pic.style.width = `${pw}px`;
    pic.style.height = `${ph}px`;
    root.style.width = `${pw + 2 * MARGIN}px`;
  };
  const draw = () => {
    if (!last) return;
    const pw = Math.round(DOCK_WIDTH * scale * (window.devicePixelRatio || 1));
    const ph = Math.max(16, Math.round(pw / aspect));
    if (pic.width !== pw || pic.height !== ph) {
      pic.width = pw;
      pic.height = ph;
    }
    const g = pic.getContext('2d')!;
    g.fillStyle = 'rgba(9,10,15,0.97)';
    g.fillRect(0, 0, pw, ph);
    g.drawImage(last, 0, 0, pw, ph);
  };
  // to the front (only when not already: moving the element would cancel the click on its X)
  const front = () => {
    if (document.body.lastElementChild !== root) document.body.append(root);
  };

  // move by the title bar (the bar stays reachable)
  let grab: { dx: number; dy: number } | null = null;
  bar.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    front();
    const r = root.getBoundingClientRect();
    grab = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    bar.setPointerCapture(e.pointerId);
  });
  bar.addEventListener('pointermove', (e) => {
    if (!grab) return;
    const w = root.offsetWidth;
    root.style.left = `${Math.min(window.innerWidth - 60, Math.max(-w + 60, e.clientX - grab.dx))}px`;
    root.style.top = `${Math.min(window.innerHeight - BAR, Math.max(0, e.clientY - grab.dy))}px`;
  });
  bar.addEventListener('pointerup', () => (grab = null));
  x.addEventListener('click', () => onClose());
  root.addEventListener('pointerdown', front);

  // resize from a corner: the opposite corner stays put; the picture is re-drawn sharp when let go
  grips.forEach((gEl, k) => {
    let anchor: { x: number; y: number } | null = null;
    gEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      front();
      const r = root.getBoundingClientRect();
      anchor = { x: k === 0 || k === 2 ? r.right : r.left, y: k < 2 ? r.bottom : r.top };
      gEl.setPointerCapture(e.pointerId);
      gEl.classList.add('hot');
    });
    gEl.addEventListener('pointermove', (e) => {
      if (!anchor) return;
      const wx = Math.abs(e.clientX - anchor.x) - 2 * MARGIN;
      const wy = (Math.abs(e.clientY - anchor.y) - BAR - MARGIN) * aspect;
      const maxS = Math.max(
        MIN_SCALE,
        Math.min(MAX_SCALE, (window.innerWidth - 2 * MARGIN) / DOCK_WIDTH),
      );
      scale = Math.min(maxS, Math.max(MIN_SCALE, Math.max(wx, wy) / DOCK_WIDTH));
      size();
      const r = root.getBoundingClientRect();
      root.style.left = `${k === 0 || k === 2 ? anchor.x - r.width : anchor.x}px`;
      root.style.top = `${k < 2 ? anchor.y - r.height : anchor.y}px`;
    });
    gEl.addEventListener('pointerup', () => {
      anchor = null;
      gEl.classList.remove('hot');
      draw();
    });
  });

  return {
    root,
    show(src) {
      last = src;
      aspect = src.width / Math.max(src.height, 1);
      size();
      draw();
    },
    setTitle(text, c) {
      title.textContent = text;
      if (c !== colour) {
        colour = c;
        title.style.color = c;
        root.style.setProperty('--wc', c);
      }
    },
    close() {
      root.remove();
    },
  };
}
