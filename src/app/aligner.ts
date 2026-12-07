// aligner.ts — Unity's ALIGNMENT: every run is moved (3 shifts + 3 turns) so its bone matches the first frame of run 1;
// the same move is applied to all time steps of that run. Off = the data as scanned.
// The data array itself is changed, so everything computed from it starts again (Computer.reset, dataVersion).
import type { Ensemble } from '../data/ensemble';
import { alignReport, register, resample, type AlignResult } from '../stats/align';
import type { Computer } from './compute';
import type { ViewState } from './state';
import type { Store } from './store';

export function createAligner(ens: Ensemble, store: Store<ViewState>, computer: Computer) {
  const { M, T, X, Y, Z, N3 } = ens;
  const centre = ens.meta.align_centre;
  // the data as loaded: its bytes (uint8 data sets), or a copy made the first time it is needed
  let original: Float32Array | null = null;
  const lo = ens.meta.data_min;
  const k8 = (ens.meta.data_max - ens.meta.data_min) / 255;
  const raw8 = ens.raw8;
  const source = (): ((i: number) => number) => {
    if (raw8) return (i) => lo + raw8[i] * k8;
    if (!original) original = ens.data.slice();
    const o = original;
    return (i) => o[i];
  };

  let result: AlignResult | null = null;
  let applied = false;
  let busy = false;

  const later = (work: () => void) => setTimeout(work, 30); // lets the page show "Computing …" first

  function computeNow(): void {
    try {
      const src = source();
      result = register(
        (e) => (i) => src(e * T * N3 + i),
        M,
        X,
        Y,
        Z,
        ens.meta.voxel_mm ?? 0,
        centre,
      );
      store.set({ alignReport: alignReport(result, ens.runNames, (ens.meta.voxel_mm ?? 0) > 0) });
      if (result.note) store.set({ alignOn: false });
    } catch (err) {
      result = null;
      store.set({ alignOn: false, alignReport: `Alignment failed: ${String(err)}` });
    }
  }

  function apply(on: boolean): void {
    const src = source();
    if (on && result) resample(src, ens.data, M, T, X, Y, Z, result, centre);
    else for (let i = 0; i < ens.data.length; i++) ens.data[i] = src(i);
    applied = on && !!result;
    computer.reset();
    store.set((s) => ({ dataVersion: s.dataVersion + 1 }));
  }

  /** Brings the data in line with the toggle (computing the moves first if needed). */
  function sync(): void {
    const want = store.get().alignOn;
    if (busy || want === applied) return;
    busy = true;
    if (want && !result) store.set({ alignReport: 'Computing …' });
    later(() => {
      if (want && !result) computeNow();
      apply(store.get().alignOn);
      busy = false;
      sync(); // the toggle may have changed meanwhile
    });
  }

  store.subscribe(sync);
  sync(); // a data set may open with the alignment on

  return {
    /** Finds the move of every run again; applies it when the alignment is on. */
    compute(): void {
      if (busy) return;
      busy = true;
      store.set({ alignReport: 'Computing …' });
      later(() => {
        computeNow();
        if (store.get().alignOn) apply(true);
        busy = false;
        sync();
      });
    },
  };
}
