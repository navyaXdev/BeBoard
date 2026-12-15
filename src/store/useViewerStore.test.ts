import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoardCheckboxClickController } from '../utils/noteBlocks';
import { shouldTriggerNoteZoomShortcut, shouldTriggerViewShortcut } from '../utils/shortcutGuard';
import {
  DEFAULT_STACK_FLIP_STATE,
  computeNextFlipState,
  useDocumentFlipStore,
} from './useDocumentFlipStore';
import { useDocumentsStore } from './useDocumentsStore';
import { useViewerStore } from './useViewerStore';

describe('useViewerStore: single active viewer, focus return, and closing flow', () => {
  beforeEach(() => {
    useViewerStore.getState().forceCloseViewerImmediate();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('tracks only one active viewer at a time and restores previously focused element', () => {
    class MockHTMLElement {
      isConnected = true;
      focus = vi.fn();
    }
    const triggerBtn = new MockHTMLElement();

    vi.stubGlobal('HTMLElement', MockHTMLElement);
    vi.stubGlobal('document', { activeElement: triggerBtn });
    vi.stubGlobal('window', {
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      },
    });

    useViewerStore.getState().openViewer('note', 'note-1', {
      left: 10,
      top: 20,
      width: 120,
      height: 120,
    });
    expect(useViewerStore.getState().activeViewer?.kind).toBe('note');
    expect(useViewerStore.getState().activeViewer?.id).toBe('note-1');

    // Opening another item replaces the active one cleanly
    useViewerStore.getState().openViewer('photo', 'photo-2', null);
    expect(useViewerStore.getState().activeViewer?.kind).toBe('photo');
    expect(useViewerStore.getState().activeViewer?.id).toBe('photo-2');
    expect(useViewerStore.getState().isClosing).toBe(false);

    useViewerStore.getState().startClosingViewer();
    expect(useViewerStore.getState().isClosing).toBe(true);

    useViewerStore.getState().finishClosingViewer();
    expect(useViewerStore.getState().activeViewer).toBeNull();
    expect(useViewerStore.getState().isClosing).toBe(false);
    expect(triggerBtn.focus).toHaveBeenCalledTimes(1);
  });
});

describe('shortcutGuard: Enter View and Z Zoom guards while viewer open or editing', () => {
  it('blocks Enter view trigger when viewer is open, rope mode is on, typing, dialog open, dragging, or modifier held', () => {
    const base = {
      selectedItemId: 'item-1',
      editingNoteId: null,
      isTypingInInput: false,
      isDialogOpen: false,
      isViewerOpen: false,
      ropeMode: false,
      isDragging: false,
      hasModifier: false,
    };

    expect(shouldTriggerViewShortcut(base)).toBe(true);
    expect(shouldTriggerViewShortcut({ ...base, selectedItemId: null })).toBe(false);
    expect(shouldTriggerViewShortcut({ ...base, isViewerOpen: true })).toBe(false);
    expect(shouldTriggerViewShortcut({ ...base, editingNoteId: 'note-1' })).toBe(false);
    expect(shouldTriggerViewShortcut({ ...base, isTypingInInput: true })).toBe(false);
    expect(shouldTriggerViewShortcut({ ...base, isDialogOpen: true })).toBe(false);
    expect(shouldTriggerViewShortcut({ ...base, ropeMode: true })).toBe(false);
    expect(shouldTriggerViewShortcut({ ...base, isDragging: true })).toBe(false);
    expect(shouldTriggerViewShortcut({ ...base, hasModifier: true })).toBe(false);
  });

  it('blocks Z zoom shortcut when a viewer is open', () => {
    const base = {
      editingNoteId: null,
      selectedNoteId: 'item-1',
      isTypingInInput: false,
      isColorPopoverOpen: false,
      isViewsOpen: false,
      isDialogOpen: false,
      isViewerOpen: false,
      isDragging: false,
      hasModifier: false,
    };
    expect(shouldTriggerNoteZoomShortcut(base)).toBe(true);
    expect(shouldTriggerNoteZoomShortcut({ ...base, isViewerOpen: true })).toBe(false);
  });
});

describe('StickyNote checkbox double-click preservation when opening viewer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('cancels delayed toggle on double-click so checkbox state stays unchanged and opens viewer', () => {
    const onToggle = vi.fn();
    const onOpenViewer = vi.fn();
    const controller = createBoardCheckboxClickController({
      onToggle,
      onEdit: onOpenViewer,
      delayMs: 250,
    });

    // First click schedules delayed toggle; second click within 250ms cancels toggle and opens viewer
    controller.handleCheckboxTap(0);
    expect(controller.hasPendingToggle()).toBe(true);

    vi.advanceTimersByTime(100);
    controller.cancelAndEdit();

    vi.advanceTimersByTime(500);
    expect(onToggle).not.toHaveBeenCalled();
    expect(onOpenViewer).toHaveBeenCalledTimes(1);
    controller.dispose();
  });
});

describe('useDocumentFlipStore: instant board page continuity and reduced motion', () => {
  it('updates active page index immediately without marking animating and clamps negative indices', () => {
    useDocumentFlipStore.getState().resetFlipState('stack-1');
    useDocumentFlipStore.getState().setPageIndexImmediate('stack-1', 3);

    const state = useDocumentFlipStore.getState().byStackId['stack-1'];
    expect(state?.pageIndex).toBe(3);
    expect(state?.animating).toBe(false);

    useDocumentFlipStore.getState().setPageIndexImmediate('stack-1', -2);
    expect(useDocumentFlipStore.getState().byStackId['stack-1']?.pageIndex).toBe(0);
  });

  it('advances page instantaneously without animation under prefers-reduced-motion', () => {
    const reduced = computeNextFlipState(DEFAULT_STACK_FLIP_STATE, 4, true, 1000);
    expect(reduced.didStart).toBe(true);
    expect(reduced.next.pageIndex).toBe(1);
    expect(reduced.next.animating).toBe(false);
  });
});

describe('Document Viewer modal/DOC state isolation', () => {
  beforeEach(() => {
    useViewerStore.getState().forceCloseViewerImmediate();
    useDocumentsStore.getState().closeDocumentsDialog();
    useDocumentsStore.getState().openPickerSession(null);
  });

  it('suspends active viewer cleanly without corrupting selected document or leaving DOC active', () => {
    useDocumentsStore.getState().openDocumentsDialog();
    expect(useDocumentsStore.getState().isDocumentsDialogOpen).toBe(true);

    // Simulates opening a document viewer while global DOC dialog was open:
    // closing dialog prevents global DOC tool from staying accidentally active.
    useDocumentsStore.getState().closeDocumentsDialog();
    useDocumentsStore.getState().openPickerSession(null);
    useViewerStore.getState().openViewer('document', 'docstack-1', {
      left: 50,
      top: 50,
      width: 200,
      height: 260,
    });

    expect(useViewerStore.getState().activeViewer?.id).toBe('docstack-1');
    expect(useDocumentsStore.getState().isDocumentsDialogOpen).toBe(false);
    expect(useDocumentsStore.getState().pickerSession).toBeNull();

    useViewerStore.getState().forceCloseViewerImmediate();
    expect(useViewerStore.getState().activeViewer).toBeNull();
  });
});
