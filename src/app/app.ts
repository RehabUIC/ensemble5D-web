// app.ts — wires the parts together: data → settings (store) → statistics (compute) → 3D view and panels.
// The only file that knows about all the others. When the settings change, `refresh` runs once per frame.
import * as THREE from 'three';
import type { Ensemble } from '../data/ensemble';
import { EnsembleScene } from '../render/ensembleScene';
import { drawArrows, drawCores } from '../render/markers';
import { BentoView } from '../render/bentoView';
import { worldRay } from '../render/rays';
import { HeadTracker } from '../render/headTracker';
import { RealSenseHead } from '../render/realsenseHead';
import { FlowArrows } from '../render/flowArrows';
import { loadVelocity, type Velocity } from '../data/loadEnsemble';
import { travelFromFlow, type Travel } from '../data/travel';
import { createTabSync } from './tabSync';
import { createViewer } from '../render/viewer';
import { styleIndex } from '../render/volumeView';
import { centroid } from '../stats/centroid';
import { presetOps, questionView } from '../stats/questions';
import { deltaOf, noDelta } from '../stats/slide';
import { createChainCards, slotKinds, type SlotKind } from '../ui/chainCards';
import { h } from '../ui/dom';
import { createRunCards } from '../ui/runCards';
import { createSettingsPanel } from '../ui/settingsPanel';
import { createTimeline } from '../ui/timeline';
import { Computer, questionInputs, type Computed, type Stage } from './compute';
import { createCoreTables } from './coreTables';
import { attachInput } from './input';
import { arrowEnds, cropHandle, createPicker, offsetQuat, visualAxis } from './picker';
import {
  CORE_COLOURS,
  MAX_CORES,
  RUN_PALETTE,
  boxOrders,
  initialState,
  litRuns,
  litSteps,
  questionMode,
  runColour,
  type Core,
  type ViewState,
} from './state';
import { createStore } from './store';
import { createAligner } from './aligner';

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

/**
 * Where the first core starts: the middle of the volume, or, when nothing ever shows there (e.g. between the lungs),
 * the nearest voxel whose value ever reaches a third of the data's top.
 */
function firstVoxelOf(ens: Ensemble): [number, number, number] {
  const { X, Y, Z, N3, data } = ens;
  const c: [number, number, number] = [Math.floor(X / 2), Math.floor(Y / 2), Math.floor(Z / 2)];
  const peak = new Float32Array(N3);
  for (let k = 0; k < data.length; k += N3)
    for (let v = 0; v < N3; v++) if (data[k + v] > peak[v]) peak[v] = data[k + v];
  const want = ens.meta.data_max / 3;
  if (peak[(c[2] * Y + c[1]) * X + c[0]] >= want) return c;
  let best = c;
  let bestD = Infinity;
  for (let z = 0; z < Z; z++)
    for (let y = 0; y < Y; y++)
      for (let x = 0; x < X; x++) {
        if (peak[(z * Y + y) * X + x] < want) continue;
        const d = (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = [x, y, z];
        }
      }
  return best;
}

export function startApp(root: HTMLElement, ens: Ensemble, datasetId: string): void {
  const store = createStore<ViewState>(initialState(ens, datasetId));
  const computer = new Computer(ens);
  const aligner = createAligner(ens, store, computer);

  // ---- the page
  const view = h('div', { class: 'view' });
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
  root.append(view, topLeft, topRight, help);
  optionsBtn.addEventListener('click', () => store.set((s) => ({ settingsOpen: !s.settingsOpen })));

  const viewer = createViewer(view);
  const scene = new EnsembleScene(viewer.scene, RUN_PALETTE);
  const dims: [number, number, number] = [ens.X, ens.Y, ens.Z];
  scene.fitMain(dims);
  scene.setFloorGrid(
    new THREE.Vector3(ens.X, ens.Y, ens.Z).divideScalar(Math.max(ens.X, ens.Y, ens.Z)),
  );

  const runCards = createRunCards(store, ens.runNames);
  const timeline = createTimeline(store, ens.T);
  const actions = {
    resetTurn: () => store.set({ yaw: 0, pitch: 0 }),
    computeAlignment: () => aligner.compute(),
    fitView: () => scene.resetMain(),
    // the slides (δ): fitted with the question engine at the active core (Unity's κ̂ fit / δ̂ free / Reset)
    autoKappa: () => {
      const s = store.get();
      const r = computer.questions.autoKappa(questionInputs(s, ens.T, pickVoxel(s)));
      if (!r) return store.set({ deltaNote: computer.questions.note });
      store.set({
        delta: { ...s.delta, kappa: r.kappa, p0: r.p0, extra: new Array(ens.M).fill(0), blend: 1 },
        deltaSource: 'kappa',
        deltaNote: computer.questions.note,
      });
    },
    autoDelta: () => {
      const s = store.get();
      const extra = computer.questions.autoDelta(questionInputs(s, ens.T, pickVoxel(s)));
      store.set({
        delta: { ...s.delta, kappa: 0, blend: 1, extra },
        deltaSource: 'auto',
        deltaNote: computer.questions.note,
      });
    },
    resetDelta: () =>
      store.set({ delta: noDelta(ens.M, ens.params), deltaNote: '', deltaSource: 'none' }),
    // the Analysis tab
    showData: () => store.set({ question: -1, analytical: false, bento: false }),
    askAnalytical: () => {
      const s = store.get();
      const fresh = !s.analytical; // fresh: mean over runs, max over time, on both routes
      store.set({
        analytical: true,
        question: -1,
        bento: false,
        showStats: true,
        gapView: 'gap',
        ...(fresh
          ? {
              mfRho: 'mean',
              tfRho: 'mean',
              mfSigma: 'max',
              tfSigma: 'max',
              leftTimeFirst: true,
              rightTimeFirst: false,
            }
          : {}),
      } as Partial<ViewState>);
    },
    askQuestion: (i: number) => {
      const view = questionView(i);
      if (view) {
        // shown like the Analytical view: both routes' Over Runs / Over Time cards with their dropdowns
        store.set({
          ...view,
          leftTimeFirst: true, // a question compares time first (left) with member first (right)
          rightTimeFirst: false,
          question: i,
          analytical: true,
          bento: false,
          showStats: true,
          deltaNote: '',
        } as Partial<ViewState>);
        return;
      }
      const o = presetOps(i);
      store.set({
        question: i,
        analytical: false,
        bento: false,
        showStats: true,
        qRho: o.rho,
        qSigma: o.sigma,
        qMemberFirst: o.memberFirst,
        qShowGap: o.showGap,
        gapView: 'gap', // a new question starts on its answer
        deltaNote: '',
      });
      if (o.slides === 'autoDelta') actions.autoDelta();
      else if (o.slides === 'autoKappa') actions.autoKappa();
      else if (o.slides === 'reset') actions.resetDelta();
      if (o.slides === 'autoDelta' || o.slides === 'autoKappa') {
        // the current step moves to the aligned event
        const s = store.get();
        const t = computer.questions.alignedEventTime(questionInputs(s, ens.T, pickVoxel(s)));
        if (t >= 0) store.set({ time: t });
      }
    },
    showBento: () => store.set({ bento: true, question: -1, analytical: false }),
  };
  const panel = createSettingsPanel(store, ens, actions, computer.questions);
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
  const tables = createCoreTables(store, ens, scene, viewer.toScreen);
  const bento = new BentoView(RUN_PALETTE);
  viewer.scene.add(bento.group);
  let bentoDrag: { x: number; kappa: number } | null = null;
  const bentoInput = {
    press(ndc: THREE.Vector2) {
      const ray = worldRay(viewer.camera, ndc);
      const e = bento.under(ray);
      bento.selected = e;
      bentoDrag = null;
      const x = bento.xOn(ray);
      if (e >= 0 && x !== null) bentoDrag = { x, kappa: store.get().delta.kappa };
      pending = true;
    },
    drag(ndc: THREE.Vector2) {
      const x = bento.xOn(worldRay(viewer.camera, ndc));
      if (!bentoDrag || x === null || bento.selected < 0) return;
      // drag right / left: κ up / down in steps of 0.1 (one whole box = 10); every run shears by it
      const k =
        bentoDrag.kappa + ((x - bentoDrag.x) * 10) / Math.max(bento.boxWidth(bento.selected), 1e-4);
      const s = store.get();
      const d =
        s.delta.blend < 1e-3 ? { ...s.delta, blend: 1, extra: new Array(ens.M).fill(0) } : s.delta;
      const kappa = Math.round(k / 0.1) * 0.1;
      if (Math.abs(kappa - d.kappa) > 1e-6)
        store.set({ delta: { ...d, kappa }, deltaSource: 'manual' });
    },
    hover(ndc: THREE.Vector2) {
      const e = bento.under(worldRay(viewer.camera, ndc));
      if (e !== bento.hover) {
        bento.hover = e;
        pending = true;
      }
    },
  };

  const activeCore = (s = store.get()): Core | undefined =>
    s.cores.find((c) => c.id === s.activeCore);
  const voxelIdx = (v: [number, number, number]) => (v[2] * ens.Y + v[1]) * ens.X + v[0];
  /** the voxel the questions read: the active core's, or the middle of the volume */
  const pickVoxel = (s: ViewState): [number, number, number] =>
    activeCore(s)?.voxel ?? [Math.floor(ens.X / 2), Math.floor(ens.Y / 2), Math.floor(ens.Z / 2)];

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
    onCorePress: (core) => tables.doubleClickCheck(core),
    rowPress: (ray, hitsVolume) => tables.rowPress(ray, hitsVolume),
    rowDrag: (ray) => tables.rowDragTo(ray),
    rowRelease: () => tables.rowRelease(),
    rowHover: (ray) => tables.rowHoverAt(ray),
    tableUnder: (ray) => tables.tableUnder(ray),
    changed: () => drawMarkers(store.get()),
  });
  attachInput(viewer.canvas, {
    press: (ndc) => {
      viewer.scene.updateMatrixWorld();
      if (store.get().bento) bentoInput.press(ndc);
      else picker.press(ndc);
    },
    drag: (ndc) => (store.get().bento ? bentoInput.drag(ndc) : picker.drag(ndc)),
    release: () => {
      bentoDrag = null;
      picker.release();
    },
    hover: (ndc) => (store.get().bento ? bentoInput.hover(ndc) : picker.hover(ndc)),
    turn: (dYaw, dPitch) =>
      store.set((s) => ({
        yaw: ((((s.yaw - dYaw + 180) % 360) + 360) % 360) - 180,
        pitch: s.turnBothAxes ? Math.max(-89, Math.min(89, s.pitch - dPitch)) : s.pitch,
      })),
    move: (dx, dy, dz) => scene.moveMain(dx, dy, dz),
  });

  // a question stays lit only while its operations are on the cards: changing a dropdown ends it
  store.subscribe(() => {
    const s = store.get();
    const view = s.analytical && s.question >= 0 ? questionView(s.question) : null;
    if (
      view &&
      (s.mfRho !== view.mfRho ||
        s.mfSigma !== view.mfSigma ||
        s.tfSigma !== view.tfSigma ||
        s.tfRho !== view.tfRho ||
        !s.leftTimeFirst ||
        s.rightTimeFirst)
    )
      store.set({ question: -1 });
  });

  // ---- VALUE MEANS: Presence (the data as scanned), Velocity (how fast the tissue moves, voxel by voxel) or Travel
  // (how far it has moved since the first time step: the speed added up over time, data/travel.ts).
  // Velocity / Travel swap the values the whole viewer works on (scripts/make_velocity.py), loaded the first time;
  // the alignment is applied to them too. The value window is for CT numbers, so it is off while showing them.
  const vmeta = ens.meta.velocity;
  let velocity: Velocity | null = null;
  let travel: Travel | null = null;
  let computingTravel = false;
  // where there is tissue (the data as loaded above 4 % of its range, as scripts/make_velocity.py): kept as a mask
  // the first time, since the values are swapped for the speeds later
  let tissueMask: Uint8Array | null = null;
  const tissueTest = (): ((e: number, t: number, v: number) => boolean) => {
    const { N3, T } = ens;
    const raw8 = ens.raw8;
    if (raw8) {
      const lo = 0.04 * 255;
      return (e, t, v) => raw8[(e * T + t) * N3 + v] > lo;
    }
    const m = tissueMask;
    return m ? (e, t, v) => m[(e * T + t) * N3 + v] === 1 : () => true;
  };
  let loadingVelocity = false;
  let shownMeans: ViewState['valueMeans'] = 'presence';
  let windowBefore: boolean | null = null;
  const flowArrows = new FlowArrows();
  scene.main.root.add(flowArrows.group);
  const velocityNote = () => {
    if (!vmeta) return '';
    const mm = ens.meta.voxel_mm;
    const len = (vox: number) => (mm ? `${(vox * mm).toFixed(1)} mm` : `${vox.toFixed(2)} voxels`);
    if (store.get().valueMeans === 'travel' && travel)
      return `Travel 1.0 = ${len(travel.maxVoxels)} from where the tissue was at t0 (the farthest anywhere, brightest); it goes back down as the tissue returns. Followed with the velocity (${vmeta.method})`;
    return `Speed 1.0 = ${len(vmeta.speed_max)} per time step; ${vmeta.method}`;
  };
  const syncMeans = () => {
    const want = store.get().valueMeans;
    if (want === shownMeans) return;
    if (want === 'velocity' || want === 'travel') {
      if (!vmeta)
        return store.set({
          valueMeans: 'presence',
          velocityNote: `This data set has no velocity${want === 'travel' ? ' (travel is made from it)' : ''}`,
        });
      if (!velocity) {
        if (loadingVelocity) return;
        loadingVelocity = true;
        store.set({ velocityNote: 'Loading the velocity …' });
        loadVelocity(datasetId, ens.meta)
          .then((v) => {
            velocity = v;
            loadingVelocity = false;
            store.set({ velocityNote: velocityNote() });
            syncMeans();
          })
          .catch((err) => {
            loadingVelocity = false;
            store.set({
              valueMeans: 'presence',
              velocityNote: `Could not load the velocity: ${String(err)}`,
            });
          });
        return;
      }
      if (shownMeans === 'presence' && !ens.raw8 && !tissueMask) {
        const lo = ens.meta.data_min + 0.04 * (ens.meta.data_max - ens.meta.data_min);
        tissueMask = new Uint8Array(ens.data.length);
        for (let i = 0; i < ens.data.length; i++) tissueMask[i] = ens.data[i] > lo ? 1 : 0;
      }
      if (want === 'travel' && !travel) {
        // follow the tissue from t0 (a few seconds): show the note first
        if (!computingTravel) {
          computingTravel = true;
          store.set({ velocityNote: 'Following the tissue from t0 …' });
          const v = velocity;
          setTimeout(() => {
            travel = travelFromFlow({
              M: ens.M,
              T: ens.T,
              X: ens.X,
              Y: ens.Y,
              Z: ens.Z,
              flow: v.flow,
              meta: vmeta,
              tissue: tissueTest(),
            });
            computingTravel = false;
            syncMeans();
          }, 30);
        }
        return;
      }
      const fromPresence = shownMeans === 'presence';
      shownMeans = want;
      ens.source = { bytes: want === 'travel' ? travel!.bytes : velocity.speed8, lo: 0, k: 1 / 255 };
      store.set({ velocityNote: velocityNote() });
      if (fromPresence) {
        windowBefore = store.get().windowOn;
        if (windowBefore) store.set({ windowOn: false });
      }
    } else {
      shownMeans = want;
      ens.source = null;
      if (windowBefore) store.set({ windowOn: true });
      windowBefore = null;
    }
    aligner.reload();
  };
  store.subscribe(syncMeans);

  // ---- HeadCAVE mode: the head tracker (webcam or RealSense) and the stereo settings follow the View mode rows
  const webcam = new HeadTracker();
  const realsense = new RealSenseHead();
  webcam.onStatus = (text) => store.set({ headStatus: text });
  realsense.onStatus = (text) => store.set({ headStatus: text });
  let tracker: HeadTracker | RealSenseHead = webcam;
  // one tab per monitor: ?mode=headcave&monitor=left opens a tab straight on its monitor (and F5 keeps it)
  {
    const q = new URL(window.location.href).searchParams;
    const mon = q.get('monitor');
    if (q.get('mode') === 'headcave') store.set({ viewMode: 'headcave' });
    if (mon === 'left' || mon === 'right' || mon === 'center') store.set({ monitor: mon });
  }
  const sideSelect = h(
    'select',
    { class: 'dd', title: 'The monitor this tab shows' },
    h('option', { value: 'center' }, 'Center monitor'),
    h('option', { value: 'left' }, 'Left monitor'),
    h('option', { value: 'right' }, 'Right monitor'),
  );
  sideSelect.addEventListener('change', () =>
    store.set({ monitor: sideSelect.value as ViewState['monitor'] }),
  );
  root.append(h('div', { class: 'side-chip' }, sideSelect));
  const tabs = createTabSync(
    store,
    datasetId,
    { root: scene.main.root, offset: scene.mainOffset },
    () => store.get().viewMode === 'headcave',
  );
  const syncHeadcave = () => {
    const s = store.get();
    const hc = viewer.headcave;
    hc.on = s.viewMode === 'headcave';
    hc.monitor = s.monitor;
    hc.angle = s.monitorAngle;
    hc.stereo = s.stereo;
    hc.eyeMM = s.eyeDistance;
    const side = hc.on && s.monitor !== 'center';
    // the side monitors show only the 3D view: the panels and buttons stay on the Center tab
    root.classList.toggle('side-monitor', side);
    sideSelect.value = s.monitor;
    const u = new URL(window.location.href);
    if (hc.on) {
      u.searchParams.set('mode', 'headcave');
      u.searchParams.set('monitor', s.monitor);
    } else {
      u.searchParams.delete('mode');
      u.searchParams.delete('monitor');
    }
    if (u.href !== window.location.href) history.replaceState(null, '', u);
    // the tracker runs on the Center tab only; it sends the head to the others
    const want = s.headSource === 'realsense' ? realsense : webcam;
    if (want !== tracker) {
      if (tracker.status !== 'Head tracking off') tracker.stop();
      tracker = want;
    }
    const track = hc.on && s.headTracking && s.monitor === 'center';
    if (track && tracker.status === 'Head tracking off') void tracker.start();
    if (!track && tracker.status !== 'Head tracking off') tracker.stop();
  };
  store.subscribe(syncHeadcave);
  syncHeadcave();
  viewer.onFrame.add((dt) => {
    tracker.screenHeightM = (viewer.canvas.clientHeight * 0.0254) / 96;
    tracker.update(dt);
    const hc = viewer.headcave;
    const centre = hc.monitor === 'center';
    hc.head = !hc.on ? null : centre ? tracker.head : tabs.remoteHead;
    tabs.tick(centre ? tracker.head : undefined);
    // the view moves with the head: labels and tables follow every frame
    if (viewer.headcave.head) pending = true;
  });

  // ---- one refresh per frame at most
  let pending = true;
  let lastFrame = performance.now();
  store.subscribe(() => (pending = true));
  viewer.onFrame.add(() => {
    scene.tick();
    const now = performance.now();
    const dt = (now - lastFrame) / 1000;
    if (picker.tick(dt)) drawMarkers(store.get());
    lastFrame = now;
    if (pending) {
      pending = false;
      refresh(store.get());
    }
    tables.frame(dt);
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
      // the analytical view's boxes: the card that comes first in its box shows the first stage
      case 'mfRuns':
        return boxOrders(s).rightTF ? c.mf?.final : c.mf?.first;
      case 'mfTime':
        return boxOrders(s).rightTF ? c.mf?.first : c.mf?.final;
      case 'tfTime':
        return boxOrders(s).leftTF ? c.tf?.first : c.tf?.final;
      case 'tfRuns':
        return boxOrders(s).leftTF ? c.tf?.final : c.tf?.first;
    }
  }

  function mainStageOf(c: Computed, s: ViewState): Stage {
    // the Analytical view (and the questions shown as it): the same chain as the data view, both routes side by side.
    // TF / MF show that route's final card exactly; TF − MF shows the gap |TF − MF|, as in the data view.
    if (s.analytical) {
      computer.answer(s, pickVoxel(s)); // keeps the Analysis tab's readouts up to date
      if (s.gapView === 'tf' && c.tf) return c.tf.final;
      if (s.gapView === 'mf' && c.mf) return c.mf.final;
      if (c.gap) return c.gap;
    }
    // a preset question: its answer replaces the data
    if (questionMode(s)) return computer.answer(s, pickVoxel(s));
    // TF − MF on: the big volume shows the order gap (as in Unity)
    if (s.showStats && s.showGap && c.gap) return c.gap;
    // the big volume shows the chain's final result; colour by run / time and the trail show the data
    if (s.showStats && c.final && s.colorBy === 'value' && !s.showTrail) return c.final;
    return c.original;
  }

  function refresh(s: ViewState): void {
    const c = computer.run(s);
    // with the value window on, the overlays (original, δ, and a route whose two operations are "none") are drawn
    // from the source values and windowed in the shader, so the cut between voxels is smooth (as in Unity)
    const noneNone = (rho: string, sigma: string) => rho === 'none' && sigma === 'none';
    // a route whose two operations are "none" is the overlay itself: drawn as the δ stage (its run / time colours too)
    const swap = new Map<Stage | undefined, Stage | undefined>();
    const overlay = c.slidView ?? c.slid;
    if (c.slidView) {
      swap.set(c.original, c.originalView);
      swap.set(c.slid, c.slidView);
    }
    if (noneNone(s.overRuns, s.overTime)) {
      swap.set(c.first, overlay);
      swap.set(c.final, overlay);
    }
    if (c.mf && noneNone(s.mfRho, s.mfSigma)) {
      swap.set(c.mf.first, overlay);
      swap.set(c.mf.final, overlay);
    }
    if (c.tf && noneNone(s.tfRho, s.tfSigma)) {
      swap.set(c.tf.first, overlay);
      swap.set(c.tf.final, overlay);
    }
    const shown = (st: Stage): Stage => swap.get(st) ?? st;

    const look = (st: Stage) => ({
      style: styleIndex(s.style),
      // colour by run / time: every volume that holds the data (not a statistic) shows the frames' colours
      colorBy: st.keys && s.colorBy !== 'value' ? (s.colorBy === 'run' ? 1 : 2) : 0,
      opacity: s.opacity,
      // a windowed source stage: the colour runs over the window, brightest at "brightest at" of it
      vMin: st.win ? st.win[0] : (st.vMin ?? 0),
      vMax: st.win ? st.win[0] + (st.win[1] - st.win[0]) * s.brightAt : st.vMax,
      winLo: st.win ? st.win[0] : -1e9,
      winHi: st.win ? st.win[1] : 1e9,
      steps: s.raySteps,
      shading: s.shading,
      depthFade: s.depthFade,
      valueOpaque: s.transparencyByValue ? 0 : 1,
      level: st.win
        ? st.win[0] + (st.win[1] - st.win[0]) * s.solidLevel
        : s.solidLevel * (st.vMax / Math.max(s.brightAt, 1e-6)),
      keyMin: 0,
      keyMax: s.colorBy === 'time' ? ens.T - 1 : 0,
    });

    // the big volume
    mainStage = mainStageOf(c, s); // what picking reads (windowed values)
    const drawn = shown(mainStage);
    scene.main.setValues(drawn.values, ens.X, ens.Y, ens.Z);
    if (drawn.keys && s.colorBy !== 'value') scene.main.setKeys(drawn.keys);
    scene.main.setLook(look(drawn));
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
      const found = stageOf(kind, c, s);
      const st = found && shown(found);
      const slot = scene.slots[k];
      if (!st) {
        slot.view.visible = false;
        return;
      }
      slot.view.visible = true;
      slot.view.setValues(st.values, ens.X, ens.Y, ens.Z);
      if (st.keys && s.colorBy !== 'value') slot.view.setKeys(st.keys);
      slot.view.setLook(look(st));
    });

    // the Bento box: one volume per run instead of the big volume, its row and the tables
    const inBento = s.bento;
    root.classList.toggle('bento', inBento);
    scene.main.root.visible = !inBento;
    scene.setChainVisible(!inBento, kinds.length);
    tables.setVisible(!inBento);
    bento.group.visible = inBento;
    if (inBento) updateBento(s, c, look);

    drawMarkers(s);
    // Value means: Velocity — the arrows of the lit runs at the current time step
    if (
      s.valueMeans === 'velocity' &&
      s.showArrows &&
      velocity &&
      vmeta &&
      shownMeans === 'velocity'
    )
      flowArrows.update(
        {
          flow: velocity.flow,
          meta: vmeta,
          T: ens.T,
          dims,
          runs: litRuns(s),
          time: s.time,
          mapFor: (e) => aligner.mapFor(e),
        },
        scene.main.box,
      );
    else flowArrows.clear();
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
    tables.update(s, c);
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

  // one volume per run: run e slid by δ_e over the timeline's steps (with the trail), the strongest value per voxel
  function updateBento(
    s: ViewState,
    c: Computed,
    look: (st: Stage) => Parameters<typeof scene.main.setLook>[0],
  ): void {
    const r = viewer.renderer.domElement;
    const visH = 2 * viewer.home.z * Math.tan(THREE.MathUtils.degToRad(viewer.camera.fov / 2));
    const inset = s.settingsOpen ? 332 : 0;
    const W = (visH * Math.max(r.clientWidth - inset, 100)) / Math.max(r.clientHeight, 1);
    const longest = Math.max(ens.X, ens.Y, ens.Z);
    const box = new THREE.Vector3(ens.X, ens.Y, ens.Z).divideScalar(longest);
    const m = new THREE.Matrix4().makeRotationFromQuaternion(offsetQuat(s.initialRot)).elements;
    const tr = (i: number) =>
      Math.abs(m[i]) * box.x + Math.abs(m[i + 4]) * box.y + Math.abs(m[i + 8]) * box.z;
    bento.layout(
      ens.M,
      W * 0.97,
      visH,
      new THREE.Vector3(0, 0, 0),
      box,
      scene.main.box.quaternion,
      new THREE.Vector3(tr(0), tr(1), tr(2)),
    );
    // the steps the timeline shows now, and the trail before them (fading)
    const steps = litSteps(s, ens.T).map((t) => [t, 1]);
    if (s.showTrail && s.timelineMode !== 'all') {
      const t0 = steps[0]?.[0] ?? 0;
      for (let k = 1; k <= s.trailLength && t0 - k >= 0; k++)
        steps.push([t0 - k, 1 - k / (s.trailLength + 1)]);
    }
    const stage: Stage = {
      values: new Float32Array(0),
      units: 'data',
      vMax: Math.max(ens.meta.data_max, 1e-6) * s.brightAt,
    };
    for (let e = 0; e < ens.M; e++) {
      const d = deltaOf(s.delta, ens.params, e);
      const key = JSON.stringify([steps, d, s.windowOn, s.windowLo, s.windowHi, s.dataVersion]);
      bento.setCell(
        e,
        key,
        () => {
          const out = new Float32Array(c.ens.N3);
          for (const [t, w] of steps)
            for (let v = 0; v < c.ens.N3; v++) {
              const x = c.slide.get(e, t, v) * w;
              if (x > out[v]) out[v] = x; // slid off the run's window (NaN): nothing there
            }
          return out;
        },
        [ens.X, ens.Y, ens.Z],
        look(stage),
        { name: ens.runNames[e], colour: runColour(e), kappa: s.delta.kappa, delta: d },
      );
    }
  }

  function hasData(c: Computed, e: number, v: number): boolean {
    for (let t = 0; t < c.ens.T; t++)
      if (c.ens.data[(e * c.ens.T + t) * c.ens.N3 + v] > 0) return true;
    return false;
  }

  function layoutPanels(s: ViewState): void {
    const right = s.settingsOpen ? 344 : 12;
    // HeadCAVE: the picture is the whole monitor (a window into the room), so it is not shifted for the panel
    viewer.setRightInset(s.settingsOpen && s.viewMode !== 'headcave' ? 332 : 0);
    timeline.setWidth(window.innerWidth - right - 24);
  }

  // start with one core in the middle, as the Unity viewer's first core
  addCore(firstVoxelOf(ens));
}
