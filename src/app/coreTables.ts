// coreTables.ts — every core's table in the 3D scene, and what you can do with it (as in the Unity viewer):
//   the tables stand side by side above the big volume (in the order the cores were added) and glide to their places
//   a run's row on the activated core's table: hover = faint frame, press = selected, drag left / right = slide
//   that run in time (its own δ: "δ = manual")
//   the κ control (< κ = 0.5 >) stands left of "runs" on the active core's table
//   double-click a core (its voxel or its table): a flat copy of its table in a window
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Ensemble } from '../data/ensemble';
import type { EnsembleScene } from '../render/ensembleScene';
import { TableView } from '../render/tableView';
import { voxelTable, type Route } from '../stats/chain';
import { deltaOf } from '../stats/slide';
import { createDockWindow, type DockWindow } from '../ui/dock';
import { h } from '../ui/dom';
import { TablePainter, type TableData } from '../ui/tablePainter';
import type { Computed } from './compute';
import { offsetQuat, visualAxis, voxelLocal } from './picker';
import { CORE_COLOURS, litRuns, type Core, type ViewState } from './state';
import type { Store } from './store';

interface Entry {
  core: Core;
  painter: TablePainter;
  view: TableView;
  label: CSS2DObject;
  kappaText: HTMLElement;
  dock: DockWindow | null;
  dockVersion: number;
  data: TableData | null;
}

export function createCoreTables(
  store: Store<ViewState>,
  ens: Ensemble,
  scene: EnsembleScene,
  toScreen: (p: THREE.Vector3) => { x: number; y: number; visible: boolean },
) {
  const dims: [number, number, number] = [ens.X, ens.Y, ens.Z];
  const longest = Math.max(...dims);
  const sz = new THREE.Vector3(ens.X, ens.Y, ens.Z).divideScalar(longest); // the volume's size (scene units)
  const entries = new Map<number, Entry>();
  let rowHover = -1;
  let rowSelected = -1;
  let rowDrag: { e: number; t: number; delta: number } | null = null;
  let lastPress = { id: -1, time: 0 };
  let lastComputed: Computed | null = null;

  const colourOf = (c: Core) => CORE_COLOURS[(c.number - 1) % CORE_COLOURS.length];
  /** the mouse turn alone (the tables stay as they are placed before it) */
  const mouseTurn = (s: ViewState) =>
    scene.main.box.quaternion.clone().multiply(offsetQuat(s.initialRot).invert());
  /** the box's extent once the initial offset has turned it */
  const turnedBox = (s: ViewState) => {
    const m = new THREE.Matrix4().makeRotationFromQuaternion(offsetQuat(s.initialRot)).elements;
    const r = (i: number) =>
      Math.abs(m[i]) * sz.x + Math.abs(m[i + 4]) * sz.y + Math.abs(m[i + 8]) * sz.z;
    return new THREE.Vector3(r(0), r(1), r(2));
  };
  const wallH = () => Math.max(sz.y * 0.35, sz.y * 0.7); // Unity: max(plot height 0.35, 0.7) of the volume's height
  /** tables side by side above the volume, in the order the cores were added */
  const coreOffset = (s: ViewState, id: number) => {
    const n = s.cores.length;
    const i = s.cores.findIndex((c) => c.id === id);
    return i < 0 || n <= 1 ? 0 : (i - (n - 1) * 0.5) * sz.x * 1.65;
  };

  function makeEntry(core: Core): Entry {
    const painter = new TablePainter();
    const kappaText = h('span', { class: 'ktext' }, 'κ = 0');
    const card = h(
      'div',
      { class: 'kappa-card' },
      h('button', { class: 'btn small', onclick: () => stepKappa(-1) }, '<'),
      kappaText,
      h('button', { class: 'btn small', onclick: () => stepKappa(1) }, '>'),
    );
    // the CSS2D element only places it; the card inside scales (a scale on the placed element would move it)
    const view = new TableView(painter, h('div', { class: 'kappa-anchor' }, card), scene.main);
    scene.main.root.add(view.root);
    const el = h('div', { class: 'core-label' });
    const label = new CSS2DObject(el);
    label.center.set(0.5, 0);
    view.root.add(label);
    const s = store.get();
    view.offsetX = view.targetX = coreOffset(s, core.id); // the new table appears in its place
    return { core, painter, view, label, kappaText, dock: null, dockVersion: -1, data: null };
  }

  /** One click of the κ buttons: κ ± 0.5, every run sheared by it; δ becomes manual. */
  function stepKappa(dir: number): void {
    const s = store.get();
    const d =
      s.delta.blend < 1e-3 ? { ...s.delta, blend: 1, extra: new Array(ens.M).fill(0) } : s.delta;
    const step = 0.5;
    const kappa = Math.round((d.kappa + dir * step) / step) * step;
    store.set({ delta: { ...d, kappa }, deltaSource: 'manual', deltaNote: '' });
  }

  /** Run e's δ (time steps) set by its own extra term only; the source becomes "manual". */
  function setManualDelta(e: number, target: number): void {
    const s = store.get();
    target = Math.min(ens.T - 1, Math.max(-(ens.T - 1), target));
    // nothing was slid yet: start from no law
    const d =
      s.delta.blend < 1e-3
        ? { ...s.delta, blend: 1, kappa: 0, extra: new Array(ens.M).fill(0) }
        : s.delta;
    const extra = target / d.blend - d.kappa * (ens.params[e] - d.p0);
    if (Math.abs(extra - (d.extra[e] ?? 0)) < 1e-6 && d === s.delta) return;
    const next = [...d.extra];
    next[e] = extra;
    store.set({ delta: { ...d, extra: next }, deltaSource: 'manual', deltaNote: '' });
  }

  /** where a core's voxel is in its table's space: now, and before the mouse turned the volume */
  function voxelInTable(s: ViewState, e: Entry): { now: THREE.Vector3; rest: THREE.Vector3 } {
    scene.main.box.updateMatrix();
    const side = new THREE.Vector3(e.view.offsetX, 0, 0);
    const now = voxelLocal(e.core.voxel, dims).applyMatrix4(scene.main.box.matrix);
    const rest = now.clone().applyQuaternion(mouseTurn(s).invert());
    return { now: now.sub(side), rest: rest.sub(side) };
  }

  /** Place a table: its side offset, its floor and depth, the link, the "core n" label. */
  function placeEntry(s: ViewState, e: Entry): void {
    // the table does not turn with the volume: it keeps facing the viewer, only its link follows the voxel
    e.view.root.quaternion.identity();
    e.view.root.position.set(e.view.offsetX, 0, 0);
    const tb = turnedBox(s);
    e.view.floorY = tb.y * 0.5 + sz.y * 0.12;
    const { now: pv, rest } = voxelInTable(s, e);
    // at the depth the picked voxel has before the mouse turn (so a turn does not move the table)
    e.view.wallZ = Math.min(tb.z / 2, Math.max(-tb.z / 2, rest.z));
    const L = e.painter.layout;
    const depth = sz.z * s.rawTableDepth;
    e.view.place(
      L,
      {
        shown: !!e.data?.rawShown,
        depth,
        shiftX: sz.x * 0.012 * Math.min(1, depth / 0.22),
        shiftY: (L.WH / ens.M) * s.rawTableHeight,
      },
      !!e.data?.timeFirst,
    );
    const ub = visualAxis(1, offsetQuat(s.initialRot)).b; // the data axis standing upright
    const half = (0.5 / dims[ub]) * (dims[ub] / longest);
    const topX = e.view.setLink(pv, half, sz.x, colourOf(e.core));
    e.label.position.set(topX, e.view.floorY - L.pad * 0.6, e.view.wallZ);
    const el = e.label.element;
    el.textContent = `core ${e.core.number}`;
    el.style.color = colourOf(e.core);
    const isActive = e.core.id === s.activeCore;
    e.view.kappa.visible = isActive;
    e.view.kappa.element.style.display = isActive ? '' : 'none';
    e.kappaText.textContent = `κ = ${Math.abs(s.delta.kappa) < 1e-4 ? '0' : +s.delta.kappa.toFixed(2)}`;
    if (isActive) {
      // the card keeps its size on the table (156 UI px = 156 × 0.0015 W), like the table's labels
      e.view.root.updateWorldMatrix(true, true);
      const a = e.view.kappa.position.clone().applyMatrix4(e.view.root.matrixWorld);
      const b = e.view.kappa.position
        .clone()
        .add(new THREE.Vector3(156 * 0.0015 * sz.x, 0, 0))
        .applyMatrix4(e.view.root.matrixWorld);
      const pa = toScreen(a);
      const pb = toScreen(b);
      const k = Math.hypot(pb.x - pa.x, pb.y - pa.y) / 156;
      (e.view.kappa.element.firstElementChild as HTMLElement).style.scale = String(
        Math.max(0.3, Math.min(3, k)),
      );
    }
  }

  function paintEntry(s: ViewState, c: Computed, e: Entry): void {
    // the strip follows the formula shown: a question's (ρ first → row, σ first → column), else the card order
    const preset = !s.analytical && s.question >= 0;
    const asking = s.analytical || preset;
    const useTF = s.analytical
      ? s.gapView === 'tf'
      : preset
        ? s.qShowGap
          ? s.gapView === 'tf'
          : !s.qMemberFirst
        : s.timeFirst;
    const route: Route = preset
      ? { rho: s.qRho, sigma: s.qSigma, oneRun: s.oneRun }
      : s.analytical
        ? useTF
          ? { rho: s.tfRho, sigma: s.tfSigma, oneRun: s.oneRunTF }
          : { rho: s.mfRho, sigma: s.mfSigma, oneRun: s.oneRun }
        : { rho: s.overRuns, sigma: s.overTime, oneRun: s.oneRun };
    const firstStage = asking ? (useTF ? c.tf?.first : c.mf?.first) : c.first;
    const finalStage = asking ? (useTF ? c.tf?.final : c.mf?.final) : c.final;
    const dataMax = Math.max(c.ens.meta.data_max, 1e-6) * s.brightAt;
    const v = (e.core.voxel[2] * ens.Y + e.core.voxel[1]) * ens.X + e.core.voxel[0];
    const table = voxelTable(c.ens, c.slide, c.sel, route, v);
    const deltas = ens.runNames.map((_, k) => deltaOf(s.delta, ens.params, k));
    const isActive = e.core.id === s.activeCore;
    const raw = Array.from({ length: ens.M }, (_, r) =>
      Array.from({ length: ens.T }, (_, t) => c.ens.data[(r * ens.T + t) * c.ens.N3 + v]),
    );
    e.data = {
      M: ens.M,
      T: ens.T,
      runNames: ens.runNames,
      W: sz.x,
      wallH: wallH(),
      grid: table.grid,
      raw,
      rawShown: deltas.some((d) => Math.abs(d) > 1e-6), // while any run is slid
      runOn: s.runSelected,
      steps: c.sel.steps,
      timeFirst: useTF,
      rowStrip: table.rowStrip,
      colStrip: table.colStrip,
      final: useTF ? table.tf : table.mf,
      mf: table.mf,
      tf: table.tf,
      rho: route.rho,
      sigma: route.sigma,
      deltas,
      dataMax,
      stripMax: firstStage?.vMax ?? dataMax,
      finalMax: finalStage?.vMax ?? dataMax,
      colormap: s.colormap,
      colormapReversed: s.colormapReversed,
      showValues: s.valueLabels === 'always',
      newTableTransparency: s.newTableTransparency,
      colour: colourOf(e.core),
      coreNumber: e.core.number,
      linkX: null, // the "core n" label is its own element (it follows the link every frame)
      rowHover: isActive ? rowHover : -1,
      rowSelected: isActive ? rowSelected : -1,
    };
    e.painter.paint(e.data);
    if (e.data.rawShown) e.painter.paintRaw(e.data, e.view.rawCanvasEl);
    if (e.dock) {
      e.dock.setTitle(`core ${e.core.number}`, colourOf(e.core));
      e.dock.show(e.painter.canvas);
    }
  }

  function repaintActive(): void {
    const s = store.get();
    const e = s.activeCore !== null ? entries.get(s.activeCore) : undefined;
    if (e && lastComputed) {
      paintEntry(s, lastComputed, e);
      placeEntry(s, e);
    }
  }

  /** the run whose row of the active core's table the ray hits (−1 = none), and the time along the row */
  function rowUnder(ray: THREE.Ray): { e: number; t: number } {
    const s = store.get();
    const ent = s.activeCore !== null ? entries.get(s.activeCore) : undefined;
    if (!ent) return { e: -1, t: 0 };
    const p = ent.view.wallPoint(ray);
    const W = sz.x;
    const WH = wallH();
    if (!p || p.x < -W / 2 || p.x > W / 2 || p.y < 0 || p.y > WH) return { e: -1, t: 0 };
    return {
      e: Math.min(ens.M - 1, Math.max(0, Math.floor(((WH - p.y) / WH) * ens.M))), // m01 at the top
      t: ((p.x + W / 2) / W) * ens.T - 0.5,
    };
  }

  function doubleClickCheck(core: Core): void {
    const now = performance.now();
    if (core.id === lastPress.id && now - lastPress.time < 350) {
      openDock(core.id);
      lastPress = { id: -1, time: 0 };
      return;
    }
    lastPress = { id: core.id, time: now };
  }

  function openDock(id: number): void {
    const e = entries.get(id);
    if (!e || e.dock) return;
    e.dock = createDockWindow(() => {
      e.dock?.close();
      e.dock = null;
    });
    e.dock.setTitle(`core ${e.core.number}`, colourOf(e.core));
    e.dock.show(e.painter.canvas);
  }

  return {
    /** after the settings changed: tables for new cores, none for deleted ones; repaint and place all */
    update(s: ViewState, c: Computed): void {
      lastComputed = c;
      for (const core of s.cores) {
        const old = entries.get(core.id);
        if (old) old.core = core;
        else entries.set(core.id, makeEntry(core));
      }
      for (const [id, e] of entries)
        if (!s.cores.some((k) => k.id === id)) {
          e.dock?.close();
          e.label.element.remove();
          e.view.dispose();
          entries.delete(id);
        }
      if (rowSelected >= 0 && !litRuns(s).includes(rowSelected)) rowSelected = -1;
      for (const e of entries.values()) {
        e.view.targetX = coreOffset(s, e.core.id);
        paintEntry(s, c, e);
        placeEntry(s, e);
      }
    },

    /** every frame: the tables glide to their places; their links follow the voxels as the volume turns */
    frame(dt: number): void {
      const s = store.get();
      const k = 1 - Math.exp(-dt * 7);
      for (const e of entries.values()) {
        const moving = Math.abs(e.view.offsetX - e.view.targetX) > 1e-5;
        e.view.offsetX = moving
          ? e.view.offsetX + (e.view.targetX - e.view.offsetX) * k
          : e.view.targetX;
        placeEntry(s, e);
      }
    },

    /** press on a run's row of the activated core's table: select it, drag = shift it (true = taken) */
    rowPress(ray: THREE.Ray, rayHitsVolume: boolean): boolean {
      const s = store.get();
      const { e, t } = rowUnder(ray);
      if (e < 0 || !litRuns(s).includes(e)) {
        if (s.activeCore !== null && !rayHitsVolume && rowSelected >= 0) {
          rowSelected = -1;
          repaintActive();
        }
        return false;
      }
      rowSelected = e;
      rowDrag = { e, t, delta: deltaOf(s.delta, ens.params, e) };
      store.set({ armed: true });
      const core = s.cores.find((k) => k.id === s.activeCore);
      if (core) doubleClickCheck(core); // a double click on a row still opens the table's flat copy
      repaintActive();
      return true;
    },
    rowDragging: () => rowDrag !== null,
    rowDragTo(ray: THREE.Ray): void {
      if (!rowDrag) return;
      const s = store.get();
      const ent = s.activeCore !== null ? entries.get(s.activeCore) : undefined;
      const p = ent?.view.wallPoint(ray);
      if (!p) return;
      const t = ((p.x + sz.x / 2) / sz.x) * ens.T - 0.5;
      // the row's content follows the mouse: moving it right by d steps means δ − d
      setManualDelta(rowDrag.e, Math.round(rowDrag.delta - (t - rowDrag.t)));
    },
    rowRelease(): void {
      rowDrag = null;
    },
    rowHoverAt(ray: THREE.Ray): void {
      const { e } = rowUnder(ray);
      const h2 = e >= 0 && litRuns(store.get()).includes(e) ? e : -1;
      if (h2 !== rowHover) {
        rowHover = h2;
        repaintActive();
      }
    },

    /** the core whose table the ray hits (its picture), if any */
    tableUnder(ray: THREE.Ray): Core | undefined {
      let best: Core | undefined;
      for (const e of entries.values()) {
        const p = e.view.wallPoint(ray);
        const L = e.painter.layout;
        if (p && p.x >= L.xMin && p.x <= L.xMax && p.y >= L.yMin && p.y <= L.yMax) best = e.core;
      }
      return best;
    },
    doubleClickCheck,
    /** the Bento box hides the tables */
    setVisible(on: boolean): void {
      for (const e of entries.values()) e.view.root.visible = on;
    },
  };
}
