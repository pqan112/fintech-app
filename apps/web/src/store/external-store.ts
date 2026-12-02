import { useSyncExternalStore } from 'react';

/**
 * Lesson 07: a hand-written external store, ~20 lines, so nothing is magic.
 * Zustand (see market-store.ts) is the same idea plus selectors and middleware.
 *
 * The contract React needs (useSyncExternalStore):
 *  - subscribe(listener) → unsubscribe. Call listener() whenever the state MAY have changed.
 *  - getSnapshot() → the current state. Must return the SAME reference while nothing changed,
 *    otherwise React thinks the state changes on every call and re-renders forever.
 *
 * So the state is immutable: setState replaces the object, never mutates it.
 */
export interface ExternalStore<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
  setState(next: T | ((prev: T) => T)): void;
}

export function createExternalStore<T>(initial: T): ExternalStore<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState(next) {
      const value = typeof next === 'function' ? (next as (prev: T) => T)(state) : next;
      // Same reference = nothing changed = nobody needs to hear about it.
      if (Object.is(value, state)) return;
      state = value;
      listeners.forEach((listener) => listener());
    },
  };
}

/**
 * Reads a slice of an ExternalStore. The component re-renders only when the SLICE changes
 * (React compares the selector result with Object.is).
 *
 * The selector must return a primitive or a reference that already lives in the state.
 * `(s) => ({ a: s.a })` builds a new object on every call: React sees "changed" every time
 * and throws "The result of getSnapshot should be cached".
 */
export function useExternalStore<T, S>(store: ExternalStore<T>, selector: (state: T) => S): S {
  return useSyncExternalStore(store.subscribe, () => selector(store.getSnapshot()));
}
