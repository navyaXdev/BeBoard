import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  hudAnchorController,
  rectsApproximatelyEqual,
  useHudAnchorsStore,
} from './useHudAnchors';

describe('useHudAnchors — ResizeObserver registry, no-op equality guard, and cleanup', () => {
  let observeSpy: ReturnType<typeof vi.fn>;
  let unobserveSpy: ReturnType<typeof vi.fn>;
  let disconnectSpy: ReturnType<typeof vi.fn>;
  let addEventSpy: ReturnType<typeof vi.fn>;
  let removeEventSpy: ReturnType<typeof vi.fn>;
  let cancelRafSpy: ReturnType<typeof vi.fn>;
  let pendingRafs: Array<FrameRequestCallback>;
  let roCallback: ResizeObserverCallback | null;

  beforeEach(() => {
    pendingRafs = [];
    roCallback = null;
    observeSpy = vi.fn();
    unobserveSpy = vi.fn();
    disconnectSpy = vi.fn();
    addEventSpy = vi.fn();
    removeEventSpy = vi.fn();
    cancelRafSpy = vi.fn();

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe = observeSpy;
      unobserve = unobserveSpy;
      disconnect = disconnectSpy;
    }

    (globalThis as Record<string, unknown>).ResizeObserver = MockResizeObserver;
    (globalThis as Record<string, unknown>).window = {
      innerWidth: 1366,
      innerHeight: 768,
      devicePixelRatio: 1,
      addEventListener: addEventSpy,
      removeEventListener: removeEventSpy,
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        pendingRafs.push(cb);
        return pendingRafs.length;
      },
      cancelAnimationFrame: cancelRafSpy,
      matchMedia: () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    };

    hudAnchorController.destroy();
    useHudAnchorsStore.setState({
      anchors: {},
      viewport: { width: 1366, height: 768, coarsePointer: false },
    });
  });

  afterEach(() => {
    hudAnchorController.destroy();
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).ResizeObserver;
  });

  it('skips store updates when measured rect has not changed and cleans up every observer on destroy', () => {
    let rect = { left: 16, top: 16, right: 204, bottom: 95.2, width: 188, height: 79.2 };
    const fakeEl = {
      isConnected: true,
      getBoundingClientRect: () => rect,
    } as unknown as HTMLElement;

    let storeChanges = 0;
    const unsub = useHudAnchorsStore.subscribe(() => {
      storeChanges += 1;
    });

    hudAnchorController.register('dossierTab', fakeEl);
    expect(observeSpy).toHaveBeenCalledWith(fakeEl);
    expect(pendingRafs.length).toBe(1);

    // Flush initial RAF -> should publish measured rect once
    pendingRafs.shift()!(16);
    expect(storeChanges).toBe(1);
    expect(useHudAnchorsStore.getState().anchors.dossierTab).toEqual(rect);

    // Trigger ResizeObserver with identical rect -> RAF runs, store update is skipped!
    roCallback?.([], {} as ResizeObserver);
    expect(pendingRafs.length).toBe(1);
    pendingRafs.shift()!(32);
    expect(storeChanges).toBe(1);

    // Trigger sub-threshold jitter (0.1px) -> still skipped!
    rect = { ...rect, left: 16.1, right: 204.1 };
    roCallback?.([], {} as ResizeObserver);
    pendingRafs.shift()!(48);
    expect(storeChanges).toBe(1);

    // Trigger meaningful change (>= 1px) -> updates store
    rect = { ...rect, bottom: 98, height: 82 };
    roCallback?.([], {} as ResizeObserver);
    pendingRafs.shift()!(64);
    expect(storeChanges).toBe(2);
    expect(useHudAnchorsStore.getState().anchors.dossierTab?.bottom).toBe(98);

    // Queue one pending RAF then unregister element -> cancels RAF & disconnects observers cleanly
    roCallback?.([], {} as ResizeObserver);
    hudAnchorController.register('dossierTab', null);

    expect(unobserveSpy).toHaveBeenCalledWith(fakeEl);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(removeEventSpy).toHaveBeenCalled();
    expect(cancelRafSpy).toHaveBeenCalled();

    unsub();
  });

  it('rectsApproximatelyEqual compares bounds with epsilon tolerance', () => {
    const a = { left: 16, top: 16, right: 204, bottom: 95.2, width: 188, height: 79.2 };
    expect(rectsApproximatelyEqual(a, { ...a, left: 16.2 })).toBe(true);
    expect(rectsApproximatelyEqual(a, { ...a, left: 17 })).toBe(false);
  });
});
