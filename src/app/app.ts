// app.ts — wires the parts together: data → settings (store) → statistics (compute) → 3D view and panels.
// The only file that knows about all the others. When the settings change, `refresh` runs once per frame.
import * as THREE from 'three';
import type { Ensemble } from '../data/ensemble';
import { EnsembleScene } from '../render/ensembleScene';
import { drawArrows, drawCores } from '../render/markers';
import { createViewer } from '../render/viewer';
import { styleIndex } from '../render/volumeView';
import { voxelTable, type Route } from '../stats/chain';
import { centroid } from '../stats/centroid';
import { autoDelta, autoKappa, deltaOf, noDelta } from '../stats/slide';
import { createChainCards, slotKinds, type SlotKind } from '../ui/chainCards';
import { CoreTable } from '../ui/coreTable';
import { createWindow, type DockWindow } from '../ui/dock';
import { h } from '../ui/dom';
import { createRunCards } from '../ui/runCards';
import { createSettingsPanel } from '../ui/settingsPanel';
import { createTimeline } from '../ui/timeline';
import { Computer, type Computed, type Stage } from './compute';
import { attachInput } from './input';
import { arrowEnds, cropHandle, createPicker, offsetQuat, visualAxis } from './picker';
import {
  CORE_COLOURS,
  MAX_CORES,
  RUN_PALETTE,
  initialState,
  litRuns,
  runColour,
  type Core,
  type ViewState,
} from './state';
import { createStore } from './store';

// the reset icons (as Unity's reset_position / reset_rotation / reset_scale)
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON_POSITION = svg(
  '<path d="M12 2v20M2 12h20"/><path d="M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
);
const ICON_ROTATION = svg('<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 3v5h-5"/>');
const ICON_SCALE = svg(
  '<rect x="3" y="11" width="10" height="10" rx="1"/><path d="M13 3h8v8M21 3l-9 9"/>',
);

export function startApp(root: HTMLElement, ens: Ensemble, datasetId: string): void {
  const store = createStore<ViewState>(initialState(ens, datasetId));
  const computer = new Computer(ens);

  // ---- the page
  const view = h('div', { class: 'view' });
  const links = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  links.setAttribute('class', 'links');
  const link = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  link.setAttribute('stroke-width', '2');
  links.append(link);
  const dock = h('div', { class: 'dock' });
  const addCoreBtn = h(
    'button',
    { class: 'btn', title: 'Add a core: a picked voxel with its run × time table' },
    '+ core',
  );
  const delCoreBtn = h(
    'button',
    { class: 'btn', title: 'Delete the activated core (click its voxel first)' },
    '🗑 core',
  );
  const topLeft = h(
    'div',
    { class: 'topleft' },
    h('span', { class: 'title' }, ens.meta.title ?? datasetId),
    addCoreBtn,
    delCoreBtn,
  );
  const optionsBtn = h('button', { class: 'btn' }, 'Hide options');
  const iconBtn = (title: string, svg: string, onclick: () => void) => {
    const b = h('button', { class: 'btn icon', title, onclick });
    b.innerHTML = svg;
    return b;
  };
  const topRight = h(
    'div',
    { class: 'topright' },
    h('span', { class: 'reset-label' }, 'Reset'),
    iconBtn('Reset position', ICON_POSITION, () => scene.resetMain()),
    iconBtn('Reset rotation', ICON_ROTATION, () => store.set({ yaw: 0, pitch: 0 })),
    iconBtn('Reset scale', ICON_SCALE, () => scene.resetScale()),
    optionsBtn,
  );
  const help = h(
    'div',
    { class: 'help' },
    'Left click: pick · right-drag: turn · wheel: nearer / farther · middle-drag: move',
  );
  root.append(view, links, dock, topLeft, topRight, help);
  optionsBtn.addEventListener('click', () => store.set((s) => ({ settingsOpen: !s.settingsOpen })));

  const viewer = createViewer(view);
  const scene = new EnsembleScene(viewer.scene, RUN_PALETTE);
  const dims: [number, number, number] = [ens.X, ens.Y, ens.Z];
  scene.setFloorGrid(
    new THREE.Vector3(ens.X, ens.Y, ens.Z).divideScalar(Math.max(ens.X, ens.Y, ens.Z)),
  );

  const runCards = createRunCards(store, ens.runNames);
  const timeline = createTimeline(store, ens.T);
  const actions = {
    resetTurn: () => store.set({ yaw: 0, pitch: 0 }),
    fitView: () => scene.resetMain(),
    autoKappa: () => {
      const v = activeVoxelIndex();
      if (v < 0)
        return store.set({
          deltaNote: 'Pick a voxel first (click the volume): κ̂ is fitted there.',
        });
      const r = autoKappa(ens, litRuns(store.get()), v);
      store.set({ delta: r.delta, deltaNote: r.note, deltaSource: 'kappa' });
    },
    autoDelta: () => {
      const v = activeVoxelIndex();
      if (v < 0)
        return store.set({
          deltaNote: 'Pick a voxel first (click the volume): δ̂ is fitted there.',
        });
      store.set({
        delta: autoDelta(ens, litRuns(store.get()), v),
        deltaSource: 'auto',
        deltaNote: 'free offsets δ̂ from each run’s peak time at the active core',
      });
    },
    resetDelta: () =>
      store.set({ delta: noDelta(ens.M, ens.params), deltaNote: '', deltaSource: 'none' }),
  };
  const panel = createSettingsPanel(store, ens, actions);
  const chain = createChainCards(
    store,
    scene,
    ens.params,
    ens.T,
    ens.runNames,
    ens.meta.data_max,
    actions,
  );
  root.append(runCards.root, timeline.root, panel.root);

  // ---- cores
  let nextCoreId = 1;
  const windows = new Map<number, { win: DockWindow; table: CoreTable }>();
  const tip = h('div', { class: 'tip' });
  tip.style.display = 'none';
  document.body.append(tip);

  const activeCore = (s = store.get()): Core | undefined =>
    s.cores.find((c) => c.id === s.activeCore);
  const voxelIdx = (v: [number, number, number]) => (v[2] * ens.Y + v[1]) * ens.X + v[0];
  const activeVoxelIndex = () => {
    const c = activeCore();
    return c ? voxelIdx(c.voxel) : -1;
  };

  const addCore = (voxel?: [number, number, number]) => {
    const s = store.get();
    if (s.cores.length >= MAX_CORES) return;
    let number = 1;
    while (s.cores.some((c) => c.number === number)) number++;
    const core: Core = {
      id: nextCoreId++,
      number,
      voxel: voxel ?? [Math.floor(ens.X / 2), Math.floor(ens.Y / 2), Math.floor(ens.Z / 2)],
    };
    store.set({ cores: [...s.cores, core], activeCore: core.id, armed: true });
  };
  const deleteCore = (id: number) => {
    const s = store.get();
    const cores = s.cores.filter((c) => c.id !== id);
    store.set({
      cores,
      activeCore: s.activeCore === id ? (cores[cores.length - 1]?.id ?? null) : s.activeCore,
      armed: s.activeCore === id ? false : s.armed, // the newest left becomes active, not activated
    });
  };
  addCoreBtn.addEventListener('click', () => addCore());
  delCoreBtn.addEventListener('click', () => {
    const c = activeCore();
    if (c && store.get().armed) deleteCore(c.id);
  });

  // ---- mouse on the 3D view
  let lastComputed: Computed | null = null;
  let mainStage: Stage | null = null;
  const picker = createPicker({
    store,
    scene,
    camera: viewer.camera,
    dims,
    shown: () => mainStage?.values ?? null,
    pressOther: (_ray, ndc) => {
      // a click on a route frame (not on its cards) chooses that route
      const f = scene.frameAt(ndc, viewer.camera);
      if (f) f();
      return !!f;
    },
    onCorePress: () => {},
    changed: () => drawMarkers(store.get()),
  });
  attachInput(viewer.canvas, {
    press: (ndc) => {
      viewer.scene.updateMatrixWorld();
      picker.press(ndc);
    },
    drag: (ndc) => picker.drag(ndc),
    release: () => picker.release(),
    hover: (ndc) => picker.hover(ndc),
    turn: (dYaw, dPitch) =>
      store.set((s) => ({
        yaw: ((((s.yaw - dYaw + 180) % 360) + 360) % 360) - 180,
        pitch: s.turnBothAxes ? Math.max(-89, Math.min(89, s.pitch - dPitch)) : s.pitch,
      })),
    move: (dx, dy, dz) => scene.moveMain(dx, dy, dz),
  });

  // ---- one refresh per frame at most
  let pending = true;
  let lastFrame = performance.now();
  store.subscribe(() => (pending = true));
  viewer.onFrame.add(() => {
    scene.tick();
    const now = performance.now();
    if (picker.tick((now - lastFrame) / 1000)) drawMarkers(store.get());
    lastFrame = now;
    if (pending) {
      pending = false;
      refresh(store.get());
    }
    updateLink();
  });
  viewer.onResize.add(() => layoutPanels(store.get()));

  function stageOf(kind: SlotKind, c: Computed, s: ViewState): Stage | undefined {
    switch (kind) {
      case 'original':
        return c.original;
      case 'delta':
        return c.slid;
      case 'runs':
        return s.timeFirst ? c.final : c.first;
      case 'time':
        return s.timeFirst ? c.first : c.final;
      case 'mfRuns':
        return c.mf?.first;
      case 'mfTime':
        return c.mf?.final;
      case 'tfTime':
        return c.tf?.first;
      case 'tfRuns':
        return c.tf?.final;
    }
  }

  function mainStageOf(c: Computed, s: ViewState): Stage {
    if (s.analytical) {
      const st = s.gapView === 'gap' ? c.gap : s.gapView === 'tf' ? c.tf?.final : c.mf?.final;
      return st ?? c.original;
    }
    // TF − MF on: the big volume shows the order gap (as in Unity)
    if (s.showStats && s.showGap && c.gap) return c.gap;
    // the big volume shows the chain's final result; colour by run / time and the trail show the data
    if (s.showStats && c.final && s.colorBy === 'value' && !s.showTrail) return c.final;
    return c.original;
  }

  function refresh(s: ViewState): void {
    const c = computer.run(s);
    lastComputed = c;
    const look = (st: Stage, isMain: boolean) => ({
      style: styleIndex(s.style),
      colorBy: isMain && st.keys && s.colorBy !== 'value' ? (s.colorBy === 'run' ? 1 : 2) : 0,
      opacity: s.opacity,
      vMin: 0,
      vMax: st.vMax,
      steps: s.raySteps,
      shading: s.shading,
      depthFade: s.depthFade,
      valueOpaque: s.transparencyByValue ? 0 : 1,
      level: s.solidLevel * (st.vMax / Math.max(s.brightAt, 1e-6)),
      keyMin: 0,
      keyMax: s.colorBy === 'time' ? ens.T - 1 : 0,
    });

    // the big volume
    mainStage = mainStageOf(c, s);
    scene.main.setValues(mainStage.values, ens.X, ens.Y, ens.Z);
    if (mainStage.keys && s.colorBy !== 'value') scene.main.setKeys(mainStage.keys);
    scene.main.setLook(look(mainStage, true));
    scene.main.setCrop(s.crop);
    scene.cropBox.visible = s.showCropBox;
    scene.cropBox.scale.set(s.crop.x1 - s.crop.x0, s.crop.y1 - s.crop.y0, s.crop.z1 - s.crop.z0);
    scene.cropBox.position.set(
      (s.crop.x0 + s.crop.x1) / 2 - 0.5,
      (s.crop.y0 + s.crop.y1) / 2 - 0.5,
      (s.crop.z0 + s.crop.z1) / 2 - 0.5,
    );
    scene.setTurn(s.yaw, s.pitch, s.initialRot);

    // the small volumes and their cards
    chain.update(s);
    const kinds = slotKinds(s);
    kinds.forEach((kind, k) => {
      const st = stageOf(kind, c, s);
      const slot = scene.slots[k];
      if (!st) {
        slot.view.visible = false;
        return;
      }
      slot.view.visible = true;
      slot.view.setValues(st.values, ens.X, ens.Y, ens.Z);
      slot.view.setLook(look(st, false));
    });

    drawMarkers(s);
    drawArrows(
      scene.arrows,
      s.showDirection && s.time < ens.T - 1
        ? litRuns(s).flatMap((e) => {
            const a = centroid(c.ens, e, s.time);
            const b = centroid(c.ens, e, s.time + 1);
            if (!a || !b) return [];
            return [
              {
                from: EnsembleScene.voxelLocal(a, dims),
                to: EnsembleScene.voxelLocal(b, dims),
                colour: runColour(e),
              },
            ];
          })
        : [],
    );

    // panels
    const active = activeCore(s);
    const dots = active
      ? ens.runNames.map((_, e) => (hasData(c, e, voxelIdx(active.voxel)) ? 1 : 0))
      : null;
    runCards.update(s, dots);
    timeline.update(s);
    panel.update(s);
    addCoreBtn.disabled = s.cores.length >= MAX_CORES;
    delCoreBtn.disabled = !(active && s.armed); // only an activated core can be deleted
    optionsBtn.textContent = s.settingsOpen ? 'Hide options' : 'Options';
    updateTables(s, c);
    layoutPanels(s);
  }

  // the cores' markers, the move arrows and the crop handles
  function drawMarkers(s: ViewState): void {
    const off = offsetQuat(s.initialRot);
    const axes = [0, 1, 2].map((a) => visualAxis(a, off).b);
    const voxelSize = new THREE.Vector3(1 / ens.X, 1 / ens.Y, 1 / ens.Z);
    drawCores(
      scene.picks,
      s.cores.map((core) => ({
        id: core.id,
        label: `core ${core.number}`,
        colour: CORE_COLOURS[(core.number - 1) % CORE_COLOURS.length],
        at: EnsembleScene.voxelLocal(core.voxel, dims),
        voxel: voxelSize,
        active: core.id === s.activeCore,
        lineAlpha: core.id === s.activeCore ? picker.state.lineAlpha : 0,
        axes,
      })),
    );
    const act = activeCore(s);
    scene.handles.setArrows(
      scene.main.box,
      act && s.armed
        ? {
            ends: arrowEnds(act.voxel, dims, off),
            hover: picker.state.hoverAxis,
            drag: picker.state.dragAxis,
          }
        : null,
    );
    scene.handles.setCrop(
      scene.main.box,
      s.showCropBox ? [0, 1, 2, 3, 4, 5].map((h) => cropHandle(h, s.crop)) : null,
      picker.state.cropDrag >= 0 ? picker.state.cropDrag : picker.state.cropHover,
    );
  }

  function hasData(c: Computed, e: number, v: number): boolean {
    for (let t = 0; t < c.ens.T; t++)
      if (c.ens.data[(e * c.ens.T + t) * c.ens.N3 + v] > 0) return true;
    return false;
  }

  function updateTables(s: ViewState, c: Computed): void {
    // windows for new cores; remove those of deleted cores
    for (const core of s.cores) {
      if (windows.has(core.id)) continue;
      const table = new CoreTable();
      const win = createWindow(
        dock,
        () => deleteCore(core.id),
        () => store.set({ activeCore: core.id, armed: true }), // a click on a core's table selects it
      );
      win.body.append(table.canvas);
      table.canvas.addEventListener('pointermove', (e) => {
        const hit = table.hitTest(e.clientX, e.clientY);
        if (!hit) return void (tip.style.display = 'none');
        tip.style.display = '';
        tip.style.left = `${e.clientX + 14}px`;
        tip.style.top = `${e.clientY + 12}px`;
        const v = table.valueAt(hit);
        tip.textContent = `${ens.runNames[hit.run]} · t${hit.time} = ${Number.isNaN(v) ? '—' : v.toFixed(3)}`;
      });
      table.canvas.addEventListener('pointerleave', () => (tip.style.display = 'none'));
      table.canvas.addEventListener('click', (e) => {
        const hit = table.hitTest(e.clientX, e.clientY);
        if (hit) store.set({ time: hit.time });
      });
      windows.set(core.id, { win, table });
    }
    for (const [id, w] of windows)
      if (!s.cores.some((k) => k.id === id)) {
        w.win.root.remove();
        windows.delete(id);
      }

    const useTF = s.analytical ? s.gapView === 'tf' : s.timeFirst;
    const route: Route = s.analytical
      ? useTF
        ? { rho: s.tfRho, sigma: s.tfSigma, oneRun: s.oneRunTF }
        : { rho: s.mfRho, sigma: s.mfSigma, oneRun: s.oneRun }
      : { rho: s.overRuns, sigma: s.overTime, oneRun: s.oneRun };
    const firstStage = s.analytical ? (useTF ? c.tf?.first : c.mf?.first) : c.first;
    const finalStage = s.analytical ? (useTF ? c.tf?.final : c.mf?.final) : c.final;
    const dataMax = Math.max(c.ens.meta.data_max, 1e-6) * s.brightAt;
    for (const core of s.cores) {
      const w = windows.get(core.id)!;
      const colour = CORE_COLOURS[(core.number - 1) % CORE_COLOURS.length];
      const v = voxelIdx(core.voxel);
      const table = voxelTable(c.ens, c.slide, c.sel, route, v);
      w.win.setTitle(`core ${core.number} · voxel (${core.voxel.join(', ')})`, colour);
      w.win.setActive(core.id === s.activeCore);
      w.table.draw({
        ens: c.ens,
        table,
        runSelected: s.runSelected,
        steps: c.sel.steps,
        time: s.time,
        timeFirst: useTF,
        rho: route.rho,
        sigma: route.sigma,
        dataMax,
        stripMax: firstStage?.vMax ?? dataMax,
        finalMax: finalStage?.vMax ?? dataMax,
        finalIsTime: !!finalStage?.isTime,
        deltas: ens.runNames.map((_, e) => deltaOf(s.delta, ens.params, e)),
        showValues: s.valueLabels === 'always',
        colour,
      });
    }
  }

  function layoutPanels(s: ViewState): void {
    const right = s.settingsOpen ? 344 : 12;
    viewer.setRightInset(s.settingsOpen ? 332 : 0);
    timeline.setWidth(window.innerWidth - right - 24);
  }

  // the line from the active core's table to its voxel
  function updateLink(): void {
    const s = store.get();
    const core = activeCore(s);
    const w = core ? windows.get(core.id) : undefined;
    if (!core || !w || !lastComputed) {
      link.setAttribute('visibility', 'hidden');
      return;
    }
    const local = EnsembleScene.voxelLocal(core.voxel, dims);
    const world = local.applyMatrix4(scene.main.pickMesh.matrixWorld);
    const p = viewer.toScreen(world);
    const r = w.win.root.getBoundingClientRect();
    link.setAttribute('x1', String(r.left + r.width / 2));
    link.setAttribute('y1', String(r.bottom));
    link.setAttribute('x2', String(p.x));
    link.setAttribute('y2', String(p.y));
    link.setAttribute('stroke', CORE_COLOURS[(core.number - 1) % CORE_COLOURS.length]);
    link.setAttribute('visibility', p.visible ? 'visible' : 'hidden');
  }

  // start with one core in the middle, as the Unity viewer's first core
  addCore();
}
