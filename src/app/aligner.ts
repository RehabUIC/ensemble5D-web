// aligner.ts — Unity's ALIGNMENT: every run is moved (3 shifts + 3 turns) so its bone matches the first frame of run 1;
// the same move is applied to all time steps of that run. Off = the data as scanned.
// The data array itself is changed, so everything computed from it starts again (Computer.reset, dataVersion).
import type { Ensemble } from '../data/ensemble';
import { alignMap, alignReport, register, resample, type AlignResult } from '../stats/align';
import type { Computer } from './compute';
import type { ViewState } from './state';
import type { Store } from './store';

export function createAligner(ens: Ensemble, store: Store<ViewState>, computer: Computer) {
  const { M, T, X, Y, Z, N3 } = ens;
  const centre = ens.meta.align_centre;
  // the data as loaded: its bytes (uint8 data sets), or a copy kept from the start (float data sets), so the
  // values can always be rebuilt from it, also after Value means: Velocity has filled the array with speeds
  const raw8 = ens.raw8;
  const original: Float32Array | null = raw8 ? null : ens.data.slice();
  const lo = ens.meta.data_min;
  const k8 = (ens.meta.data_max - ens.meta.data_min) / 255;
  const loaded = (): ((i: number) => number) => {
    if (raw8) return (i) => lo + raw8[i] * k8;
    const o = original as Float32Array;
    return (i) => o[i];
  };
  /** what the values are built from now: the data as loaded, or the speeds (Value means: Velocity) */
  const source = (): ((i: number) => number) => {
    const v = ens.source;
    if (v) return (i) => v.lo + v.bytes[i] * v.k;
    return loaded();
  };

  let result: AlignResult | null = null;
  let applied = false;
  let busy = false;

  const later = (work: () => void) => setTimeout(work, 30); // lets the page show "Computing …" first

  function computeNow(): void {
    try {
      const src = loaded(); // the bone is found in the data, also while the values are speeds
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
    /** Run e's alignment as a point / vector map while it is applied (for the velocity arrows), else null. */
    mapFor(e: number) {
      return applied && result ? alignMap(result, e, X, Y, Z, centre) : null;
    },
    /** Builds the values again from their source (after Value means changes), aligned as the toggle says. */
    reload(): void {
      const go = () => {
        if (busy) return void setTimeout(go, 50);
        busy = true;
        later(() => {
          if (store.get().alignOn && !result) computeNow();
          apply(store.get().alignOn);
          busy = false;
          sync();
        });
      };
      go();
    },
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
