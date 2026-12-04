// store.ts — a tiny state container: one object holds every setting; anyone can read it, change it,
// or be told when it changes. (Like the RunTimeGridViewer's public fields, but in one place.)

export type Listener<S> = (state: S, previous: S) => void;

export interface Store<S> {
  get(): S;
  /** Change some fields; listeners run once afterwards. */
  set(patch: Partial<S> | ((s: S) => Partial<S>)): void;
  /** Run `fn` on every change. Returns a function that stops it. */
  subscribe(fn: Listener<S>): () => void;
}

export function createStore<S extends object>(initial: S): Store<S> {
  let state = initial;
  const listeners = new Set<Listener<S>>();
  return {
    get: () => state,
    set(patch) {
      const previous = state;
      const p = typeof patch === 'function' ? patch(state) : patch;
      state = { ...state, ...p };
      listeners.forEach((fn) => fn(state, previous));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
