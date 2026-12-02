import { describe, expect, it, vi } from 'vitest';
import { createExternalStore } from './external-store';

describe('createExternalStore (Lesson 07)', () => {
  it('notifies subscribers on change and stops after unsubscribe', () => {
    const store = createExternalStore({ n: 0 });
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.setState({ n: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot()).toEqual({ n: 1 });
    off();
    store.setState({ n: 2 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('getSnapshot returns the SAME reference until the state changes', () => {
    // useSyncExternalStore relies on this: a new object per call = "changed" = render loop.
    const store = createExternalStore({ n: 0 });
    expect(store.getSnapshot()).toBe(store.getSnapshot());
  });

  it('setting the same reference does not notify', () => {
    const store = createExternalStore({ n: 0 });
    const listener = vi.fn();
    store.subscribe(listener);
    store.setState((prev) => prev);
    expect(listener).not.toHaveBeenCalled();
  });

  it('functional update receives the previous state', () => {
    const store = createExternalStore(1);
    store.setState((prev) => prev + 41);
    expect(store.getSnapshot()).toBe(42);
  });
});
