// tabSync.ts — HeadCAVE on three monitors: one browser tab per monitor, kept in step.
// The tabs of one browser on one PC talk through a BroadcastChannel (no server):
//   - settings: any change in one tab is sent to the others (except what belongs to the tab itself:
//     which monitor it shows, its panel, the head tracker's status);
//   - the big volume's position and size (wheel / middle-drag / reset);
//   - the head: the Center tab tracks it with the webcam and sends it, so the side monitors look
//     through their windows from the same eyes.
import * as THREE from 'three';
import type { ViewState } from './state';
import type { Store } from './store';

const OWN: (keyof ViewState)[] = [
  'viewMode',
  'monitor',
  'settingsOpen',
  'settingsTab',
  'headStatus',
  'headTracking',
  'headSource',
  'dataVersion',
  'alignReport',
];

type Msg =
  | { kind: 'state'; from: string; patch: Partial<ViewState> }
  | { kind: 'main'; from: string; pos: number[]; scale: number }
  | { kind: 'head'; from: string; head: number[] | null }
  | { kind: 'hello'; from: string };

export interface TabSync {
  /** the head sent by the Center tab (meters from the centre screen's middle), or null */
  remoteHead: THREE.Vector3 | null;
  /** every frame: send the volume's place, and the head when this tab tracks it (undefined: it does not) */
  tick: (head: THREE.Vector3 | null | undefined) => void;
}

export function createTabSync(
  store: Store<ViewState>,
  dataset: string,
  main: { root: THREE.Object3D; offset: THREE.Vector3 },
  /** the tabs keep in step only while this tab is in HeadCAVE mode */
  active: () => boolean,
): TabSync {
  const me = Math.random().toString(36).slice(2);
  const channel = new BroadcastChannel(`ensemble5d-${dataset}`);
  let applying = false;
  const shared = (s: Partial<ViewState>): Partial<ViewState> => {
    const out = { ...s };
    OWN.forEach((k) => delete out[k]);
    return out;
  };
  const post = (m: Msg) => {
    if (active()) channel.postMessage(m);
  };

  const sync: TabSync = { remoteHead: null, tick: () => {} };

  // settings: send what changed
  store.subscribe((s, prev) => {
    if (applying) return;
    const patch: Partial<ViewState> = {};
    (Object.keys(s) as (keyof ViewState)[]).forEach((k) => {
      if (s[k] !== prev[k]) (patch as Record<string, unknown>)[k] = s[k];
    });
    const p = shared(patch);
    if (Object.keys(p).length) post({ kind: 'state', from: me, patch: p });
  });

  let lastMain = '';
  let lastHead = '';
  channel.onmessage = (ev: MessageEvent<Msg>) => {
    const m = ev.data;
    if (!m || m.from === me || !active()) return;
    if (m.kind === 'hello') {
      // a new tab: give it the current settings and the volume's place
      post({ kind: 'state', from: me, patch: shared(store.get()) });
      lastMain = '';
      return;
    }
    if (m.kind === 'state') {
      applying = true;
      try {
        store.set(m.patch);
      } finally {
        applying = false;
      }
    } else if (m.kind === 'main') {
      main.offset.fromArray(m.pos);
      main.root.position.copy(main.offset);
      main.root.scale.setScalar(m.scale);
      lastMain = JSON.stringify([m.pos, m.scale]);
    } else if (m.kind === 'head') {
      sync.remoteHead = m.head ? new THREE.Vector3().fromArray(m.head) : null;
    }
  };

  sync.tick = (head) => {
    const key = JSON.stringify([main.offset.toArray(), main.root.scale.x]);
    if (key !== lastMain) {
      lastMain = key;
      post({ kind: 'main', from: me, pos: main.offset.toArray(), scale: main.root.scale.x });
    }
    if (head === undefined) return;
    const hk = head
      ? head
          .toArray()
          .map((v) => v.toFixed(4))
          .join(',')
      : 'none';
    if (hk !== lastHead) {
      lastHead = hk;
      post({ kind: 'head', from: me, head: head ? head.toArray() : null });
    }
  };

  post({ kind: 'hello', from: me });
  return sync;
}
