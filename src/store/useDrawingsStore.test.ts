import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { DRAWINGS_STORAGE_KEY } from '../types/drawing';
import {
  acquireStrokeMaterial,
  clearDrawingResourceCachesForTests,
  getStrokeMaterialRefCount,
  getToolTextureRefCount,
  releaseStrokeMaterial,
} from '../utils/drawingMaterials';
import {
  moveAnnotationWithinBounds,
  resizeAnnotationWithHandle,
} from '../utils/annotationGeometry';
import { eraseAnnotationsWithCapsule } from '../utils/eraserEngine';
import { resolveAnnotationShortcutAction } from '../utils/shortcutGuard';
import { findMagneticAttachment } from '../utils/snapEngine';
import { useBoardStore } from './useBoardStore';
import { useNotesStore } from './useNotesStore';
import {
  loadDrawingsFromStorage,
  selectFreehandStrokes,
  selectPrimaryAnnotationId,
  useDrawingsStore,
} from './useDrawingsStore';

function installMockLocalStorage(
  initial: Record<string, string> = {},
  options?: { throwOnSet?: boolean }
): Record<string, string> {
  const store: Record<string, string> = { ...initial };
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        if (options?.throwOnSet) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        store[k] = String(v);
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
  };
  return store;
}

function resetStores() {
  useBoardStore.setState({
    bounds: { ...DEFAULT_BOUNDS },
    past: [],
    future: [],
    dragStartBounds: null,
    draggingHandle: null,
  });
  useDrawingsStore.setState({
    annotations: [],
    past: [],
    future: [],
    parsedOk: true,
    activeTool: null,
    activeColor: '#F4F1EA',
    activeFillColor: null,
    activeSize: 0.058,
    eraserSizePreset: 'medium',
    arrowHeadStyle: 'filled',
    textFontFamily: 'caveat',
    textSizePreset: 'm',
    textBold: false,
    textItalic: false,
    textAlign: 'left',
    textBgStyle: 'paper',
    gridSnapEnabled: false,
    toolLocked: false,
    isDrawing: false,
    selectedAnnotationIds: [],
    editingTextBoxId: null,
    annotationContextMenu: null,
    statusMessage: null,
  });
}

describe('useDrawingsStore (Phase 1 & Phase 2)', () => {
  beforeEach(() => {
    installMockLocalStorage();
    resetStores();
    clearDrawingResourceCachesForTests();
  });

  it('uses annotations as single canonical state and exposes selectFreehandStrokes', () => {
    const state = useDrawingsStore.getState();
    expect('strokes' in state).toBe(false);
    expect(selectFreehandStrokes(state)).toEqual([]);
  });

  it('preserves exact world stroke and annotation coordinates when resizing every board edge', () => {
    const stroke = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#D95B4E',
      size: 0.04,
      points: [
        { x: -3.2, y: 1.5 },
        { x: 0.4, y: -0.9 },
        { x: 4.1, y: 2.2 },
      ],
    });
    const rect = useDrawingsStore.getState().commitShape({
      shape: 'rect',
      x1: -2,
      y1: -1,
      x2: 2,
      y2: 1,
      strokeColor: '#E6B84C',
      strokeWidth: 0.05,
      fillColor: '#5A94CC',
    });
    expect(stroke && rect).toBeTruthy();

    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(14, 0);
    useBoardStore.getState().endDrag();

    useBoardStore.getState().startDrag('w');
    useBoardStore.getState().updateDragToWorldPoint(-12, 0);
    useBoardStore.getState().endDrag();

    useBoardStore.getState().startDrag('n');
    useBoardStore.getState().updateDragToWorldPoint(0, 9);
    useBoardStore.getState().endDrag();

    useBoardStore.getState().startDrag('s');
    useBoardStore.getState().updateDragToWorldPoint(0, -8);
    useBoardStore.getState().endDrag();

    useBoardStore.getState().setDimensions(12, 8);

    const strokes = selectFreehandStrokes(useDrawingsStore.getState());
    expect(strokes[0].points).toEqual([
      { x: -3.2, y: 1.5 },
      { x: 0.4, y: -0.9 },
      { x: 4.1, y: 2.2 },
    ]);
    const savedRect = useDrawingsStore.getState().annotations[1];
    expect(savedRect.kind === 'shape' && [savedRect.x1, savedRect.y1, savedRect.x2, savedRect.y2]).toEqual([
      -2, -1, 2, 1,
    ]);
  });

  it('records one undo step per completed action independently from board-size undo/redo', () => {
    useBoardStore.getState().setDimensions(24, 14);
    expect(useBoardStore.getState().past).toHaveLength(1);

    const s1 = useDrawingsStore.getState().commitStroke({
      tool: 'chalk',
      color: '#F4F1EA',
      size: 0.06,
      points: [
        { x: -1, y: 0 },
        { x: 1, y: 0 },
      ],
    });
    const arrow = useDrawingsStore.getState().commitArrow({
      x1: -1,
      y1: -1,
      x2: 2,
      y2: 2,
      color: '#D95B4E',
      strokeWidth: 0.05,
      headStyle: 'filled',
    });
    expect(s1 && arrow).toBeTruthy();
    expect(useDrawingsStore.getState().annotations).toHaveLength(2);

    // Undoing board size does NOT undo annotations
    useBoardStore.getState().undo();
    expect(useBoardStore.getState().bounds.right).toBe(DEFAULT_BOUNDS.right);
    expect(useDrawingsStore.getState().annotations).toHaveLength(2);

    // Drawing undo/redo works cleanly across mixed annotation types
    expect(useDrawingsStore.getState().undoStroke()).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(1);
    expect(useDrawingsStore.getState().annotations[0].id).toBe(s1!.id);

    expect(useDrawingsStore.getState().redoStroke()).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(2);

    expect(useDrawingsStore.getState().undoStroke()).toBe(true);
    expect(useDrawingsStore.getState().undoStroke()).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(0);
    expect(useDrawingsStore.getState().undoStroke()).toBe(false);
  });

  it('safely migrates Phase 1 strokes without overwriting corrupt storage on failed load', () => {
    // 1. Legacy Phase 1 data (one without kind, one with kind: 'freehand')
    const legacyJson = JSON.stringify([
      {
        id: 'legacy-1',
        tool: 'pen',
        color: '#f4f1ea',
        size: 0.04,
        opacity: 0.96,
        points: [
          { x: -1, y: 1 },
          { x: 1, y: 1 },
        ],
        createdAt: 1000,
      },
      {
        id: 'legacy-2',
        kind: 'freehand',
        tool: 'chalk',
        color: '#abc',
        size: 0.06,
        points: [{ x: 0, y: 0 }],
        createdAt: 2000,
      },
    ]);
    const rawStore = installMockLocalStorage({ [DRAWINGS_STORAGE_KEY]: legacyJson });

    const loaded = loadDrawingsFromStorage();
    expect(loaded.parsedOk).toBe(true);
    expect(loaded.annotations).toHaveLength(2);
    expect(loaded.annotations[0].kind).toBe('freehand');
    expect(
      loaded.annotations[1].kind === 'freehand' ? loaded.annotations[1].color : null
    ).toBe('#AABBCC');
    // Must never mutate/overwrite localStorage during load
    expect(rawStore[DRAWINGS_STORAGE_KEY]).toBe(legacyJson);

    // 2. Corrupt root JSON never overwrites saved key
    const corruptRaw = '{bad-json';
    const corruptStore = installMockLocalStorage({ [DRAWINGS_STORAGE_KEY]: corruptRaw });
    useDrawingsStore.getState().hydrateDrawings();
    expect(useDrawingsStore.getState().parsedOk).toBe(false);
    expect(useDrawingsStore.getState().annotations).toEqual([]);
    expect(corruptStore[DRAWINGS_STORAGE_KEY]).toBe(corruptRaw);

    // 3. Quota error preserves memory + displays calm toast
    installMockLocalStorage({}, { throwOnSet: true });
    const committed = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#F4F1EA',
      size: 0.05,
      points: [{ x: 0, y: 0 }],
    });
    expect(committed).not.toBeNull();
    expect(useDrawingsStore.getState().statusMessage).toBe(
      'Could not save drawing: browser storage is full.'
    );
  });

  it('creates, edits, formats, moves, resizes, persists, selects, and deletes TextBoxes safely', () => {
    const store = installMockLocalStorage();
    const tb = useDrawingsStore.getState().commitTextBox({
      x: 1,
      y: 0.5,
      width: 3,
      height: 1.2,
      text: 'Suspect A\nSpotted near dock',
      fontFamily: 'ibm-plex-mono',
      fontSize: 'l',
      bold: true,
      italic: true,
      align: 'center',
      bgStyle: 'highlight',
      color: '#E6B84C',
    });
    expect(tb).not.toBeNull();
    expect(useDrawingsStore.getState().editingTextBoxId).toBe(tb!.id);
    expect(useDrawingsStore.getState().selectedAnnotationIds).toEqual([tb!.id]);

    // Edit text & finish
    useDrawingsStore.getState().updateAnnotation(tb!.id, (prev) =>
      prev.kind === 'textbox' ? { ...prev, text: 'Suspect B\nConfirmed' } : prev
    );
    useDrawingsStore.getState().startEditingTextBox(null);
    expect(useDrawingsStore.getState().editingTextBoxId).toBeNull();

    // Move & resize cleanly within bounds
    const moved = moveAnnotationWithinBounds(
      useDrawingsStore.getState().annotations[0],
      2,
      1,
      DEFAULT_BOUNDS
    );
    const resized = resizeAnnotationWithHandle(moved, 'se', 5.5, -1.5, DEFAULT_BOUNDS);
    const beforeSnap = useDrawingsStore.getState().annotations;
    useDrawingsStore.getState().commitAnnotationReplacement(beforeSnap, [resized]);

    expect(store[DRAWINGS_STORAGE_KEY]).toBeTruthy();

    // Reload and verify formatting + position persisted cleanly
    useDrawingsStore.setState({ annotations: [], past: [], future: [] });
    useDrawingsStore.getState().hydrateDrawings();
    const reloaded = useDrawingsStore.getState().annotations[0];
    expect(reloaded.kind).toBe('textbox');
    if (reloaded.kind === 'textbox') {
      expect(reloaded.text).toBe('Suspect B\nConfirmed');
      expect(reloaded.fontFamily).toBe('ibm-plex-mono');
      expect(reloaded.fontSize).toBe('l');
      expect(reloaded.bold).toBe(true);
      expect(reloaded.italic).toBe(true);
      expect(reloaded.align).toBe('center');
      expect(reloaded.bgStyle).toBe('highlight');
      expect(reloaded.width).toBeGreaterThan(3);
    }

    // Select & deselect & delete
    useDrawingsStore.getState().selectAnnotation(reloaded.id);
    expect(useDrawingsStore.getState().selectedAnnotationIds).toEqual([reloaded.id]);
    expect(selectPrimaryAnnotationId(useDrawingsStore.getState())).toBe(reloaded.id);
    useDrawingsStore.getState().selectAnnotation(null);
    expect(useDrawingsStore.getState().selectedAnnotationIds).toEqual([]);
    expect(useDrawingsStore.getState().deleteAnnotation(reloaded.id)).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(0);
  });

  it('supports multi-selection, duplication preserving bound pairs, layer ordering, smart bindings persistence & undo/redo', () => {
    installMockLocalStorage();
    const shape = useDrawingsStore.getState().commitShape({
      shape: 'rect',
      x1: -4,
      y1: -1,
      x2: -2,
      y2: 1,
      strokeColor: '#E6B84C',
      strokeWidth: 0.05,
    })!;
    const text = useDrawingsStore.getState().commitTextBox({
      x: 3,
      y: 0,
      width: 2,
      height: 1,
      text: 'Target Node',
    })!;
    useDrawingsStore.getState().startEditingTextBox(null);

    const sSnap = findMagneticAttachment(-2, 0, [shape, text], 0.4)!;
    const eSnap = findMagneticAttachment(2, 0, [shape, text], 0.4)!;
    const arrow = useDrawingsStore.getState().commitArrow({
      x1: sSnap.x,
      y1: sSnap.y,
      x2: eSnap.x,
      y2: eSnap.y,
      color: '#D95B4E',
      strokeWidth: 0.05,
      startBinding: sSnap.binding,
      endBinding: eSnap.binding,
    })!;

    // Multi-select shape + arrow (Shift-click style) and duplicate together -> bindings remap internally!
    useDrawingsStore.getState().selectAnnotation(shape.id);
    useDrawingsStore.getState().toggleAnnotationSelection(arrow.id);
    expect(useDrawingsStore.getState().selectedAnnotationIds).toEqual([shape.id, arrow.id]);

    const dupes = useDrawingsStore.getState().duplicateSelectedAnnotations(DEFAULT_BOUNDS);
    expect(dupes).toHaveLength(2);
    const dupShape = dupes[0];
    const dupArrow = dupes[1];
    expect(dupArrow.kind).toBe('arrow');
    if (dupArrow.kind === 'arrow') {
      expect(dupArrow.startBinding?.targetId).toBe(dupShape.id);
      // target `text` was NOT duplicated -> external binding cleared cleanly
      expect(dupArrow.endBinding).toBeNull();
    }

    // Reload from storage verifies smart bindings persist across sessions
    useDrawingsStore.setState({ annotations: [], past: [], future: [] });
    useDrawingsStore.getState().hydrateDrawings();
    const reloadedArrow = useDrawingsStore.getState().annotations.find((a) => a.id === arrow.id);
    expect(reloadedArrow?.kind === 'arrow' && reloadedArrow.startBinding?.targetId).toBe(shape.id);

    // Layer reordering & multi-delete
    useDrawingsStore.getState().selectAnnotation(shape.id);
    expect(useDrawingsStore.getState().reorderSelectedAnnotations('front')).toBe(true);
    const listAfterFront = useDrawingsStore.getState().annotations;
    expect(listAfterFront[listAfterFront.length - 1].id).toBe(shape.id);

    // Deleting connected target safely cleans arrow bindings and undoing restores connection
    useDrawingsStore.getState().selectAllAnnotations();
    expect(useDrawingsStore.getState().selectedAnnotationIds.length).toBeGreaterThanOrEqual(4);
    useDrawingsStore.getState().selectAnnotation(shape.id);
    expect(useDrawingsStore.getState().deleteSelectedAnnotations()).toBe(true);

    const arrowAfterTargetDelete = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === arrow.id);
    expect(arrowAfterTargetDelete?.kind === 'arrow' && arrowAfterTargetDelete.startBinding).toBeNull();

    // Undo deletion restores target AND intact magnetic binding
    expect(useDrawingsStore.getState().undoStroke()).toBe(true);
    const arrowRestored = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === arrow.id);
    expect(arrowRestored?.kind === 'arrow' && arrowRestored.startBinding?.targetId).toBe(shape.id);
  });

  it('enforces keyboard shortcut priorities (Delete/Backspace/Ctrl+D/Ctrl+A)', () => {
    // Backspace deletes selected annotations ONLY (never notes/photos/docs when selectedAnnotationCount === 0)
    expect(
      resolveAnnotationShortcutAction({
        key: 'Backspace',
        ctrlOrMeta: false,
        altKey: false,
        isDragging: false,
        isViewerOpen: false,
        isDialogOpen: false,
        isTypingInInput: false,
        hasOpenEditor: false,
        activeTool: 'select',
        selectedAnnotationCount: 1,
        hasHigherPriorityBoardItemSelection: true,
      })
    ).toBe('deleteAnnotations');

    expect(
      resolveAnnotationShortcutAction({
        key: 'Backspace',
        ctrlOrMeta: false,
        altKey: false,
        isDragging: false,
        isViewerOpen: false,
        isDialogOpen: false,
        isTypingInInput: false,
        hasOpenEditor: false,
        activeTool: null,
        selectedAnnotationCount: 0,
        hasHigherPriorityBoardItemSelection: true,
      })
    ).toBeNull();

    // Typing / open editors / viewers block all shortcuts
    expect(
      resolveAnnotationShortcutAction({
        key: 'd',
        ctrlOrMeta: true,
        altKey: false,
        isDragging: false,
        isViewerOpen: false,
        isDialogOpen: false,
        isTypingInInput: true,
        hasOpenEditor: false,
        activeTool: 'select',
        selectedAnnotationCount: 1,
        hasHigherPriorityBoardItemSelection: false,
      })
    ).toBeNull();

    // Ctrl+D duplicates and Ctrl+A selects all in select mode
    expect(
      resolveAnnotationShortcutAction({
        key: 'd',
        ctrlOrMeta: true,
        altKey: false,
        isDragging: false,
        isViewerOpen: false,
        isDialogOpen: false,
        isTypingInInput: false,
        hasOpenEditor: false,
        activeTool: 'select',
        selectedAnnotationCount: 2,
        hasHigherPriorityBoardItemSelection: false,
      })
    ).toBe('duplicateAnnotations');

    expect(
      resolveAnnotationShortcutAction({
        key: 'a',
        ctrlOrMeta: true,
        altKey: false,
        isDragging: false,
        isViewerOpen: false,
        isDialogOpen: false,
        isTypingInInput: false,
        hasOpenEditor: false,
        activeTool: 'select',
        selectedAnnotationCount: 0,
        hasHigherPriorityBoardItemSelection: false,
      })
    ).toBe('selectAllAnnotations');

    // Delete key deletes selected shape immediately after shape creation
    expect(
      resolveAnnotationShortcutAction({
        key: 'Delete',
        ctrlOrMeta: false,
        altKey: false,
        isDragging: false,
        isViewerOpen: false,
        isDialogOpen: false,
        isTypingInInput: false,
        hasOpenEditor: false,
        activeTool: 'select',
        selectedAnnotationCount: 1,
        hasHigherPriorityBoardItemSelection: false,
      })
    ).toBe('deleteAnnotations');
  });

  it('auto-selects newly created shapes and arrows cleanly and deletes via Delete/Backspace flow', () => {
    installMockLocalStorage();
    useDrawingsStore.getState().setActiveTool('rect');
    const createdRect = useDrawingsStore.getState().commitShape({
      shape: 'rect',
      x1: -2,
      y1: -1,
      x2: 2,
      y2: 1,
      strokeColor: '#E6B84C',
      strokeWidth: 0.05,
    });
    expect(createdRect).not.toBeNull();
    // Auto-select switches to 'select' cleanly when unlocked
    expect(useDrawingsStore.getState().activeTool).toBe('select');
    expect(useDrawingsStore.getState().selectedAnnotationIds).toEqual([createdRect!.id]);
    expect(useDrawingsStore.getState().deleteSelectedAnnotations()).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(0);

    // Tool locked keeps shape tool active while STILL selecting the newly created shape
    useDrawingsStore.getState().setToolLocked(true);
    useDrawingsStore.getState().setActiveTool('circle');
    const createdCircle = useDrawingsStore.getState().commitShape({
      shape: 'circle',
      x1: 0,
      y1: 0,
      x2: 2,
      y2: 2,
      strokeColor: '#5A94CC',
      strokeWidth: 0.05,
    });
    expect(useDrawingsStore.getState().activeTool).toBe('circle');
    expect(useDrawingsStore.getState().selectedAnnotationIds).toEqual([createdCircle!.id]);
    expect(useDrawingsStore.getState().deleteSelectedAnnotations()).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(0);
  });

  it('batches continuous eraser drags into one undoable action and supports cancel rollback', () => {
    useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#F4F1EA',
      size: 0.04,
      points: [
        { x: -3, y: 0 },
        { x: 3, y: 0 },
      ],
    });
    useDrawingsStore.getState().commitStroke({
      tool: 'chalk',
      color: '#E6B84C',
      size: 0.05,
      points: [
        { x: -3, y: 1 },
        { x: 3, y: 1 },
      ],
    });

    const pastBeforeErase = useDrawingsStore.getState().past.length;
    const snap = useDrawingsStore.getState().annotations;

    // Two erase steps inside one drag gesture
    const step1 = eraseAnnotationsWithCapsule(snap, { x: 0, y: -0.2 }, { x: 0, y: 0.2 }, 0.35);
    useDrawingsStore.getState().setAnnotationsLivePreview(step1.annotations);
    const step2 = eraseAnnotationsWithCapsule(
      step1.annotations,
      { x: 0, y: 0.2 },
      { x: 0, y: 1.2 },
      0.35
    );
    useDrawingsStore.getState().commitAnnotationReplacement(snap, step2.annotations);

    // One single undo step added for the whole drag, and 2 strokes split into 4 parts
    expect(useDrawingsStore.getState().past.length).toBe(pastBeforeErase + 1);
    expect(useDrawingsStore.getState().annotations).toHaveLength(4);

    // Single undo restores both intact original strokes
    expect(useDrawingsStore.getState().undoStroke()).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(2);
    expect(useDrawingsStore.getState().redoStroke()).toBe(true);
    expect(useDrawingsStore.getState().annotations).toHaveLength(4);

    // Cancelled drag rollback via live preview does not pollute history
    const histCount = useDrawingsStore.getState().past.length;
    const beforeCancel = useDrawingsStore.getState().annotations;
    useDrawingsStore.getState().setAnnotationsLivePreview([]);
    useDrawingsStore.getState().setAnnotationsLivePreview(beforeCancel);
    expect(useDrawingsStore.getState().past.length).toBe(histCount);
    expect(useDrawingsStore.getState().annotations).toHaveLength(4);
  });

  it('ref-counts shared materials and procedural textures and disposes only when unused', () => {
    const disposeTexSpy = vi.fn();
    (globalThis as Record<string, unknown>).document = {
      createElement: () => ({
        width: 256,
        height: 64,
        getContext: () => ({
          createImageData: (w: number, h: number) => ({
            width: w,
            height: h,
            data: new Uint8ClampedArray(w * h * 4),
          }),
          putImageData: () => {},
        }),
      }),
    };

    const a = acquireStrokeMaterial('chalk', '#F4F1EA', 0.92);
    const b = acquireStrokeMaterial('chalk', '#F4F1EA', 0.92);
    const c = acquireStrokeMaterial('chalk', '#E6B84C', 0.92);

    expect(a.material).toBe(b.material);
    expect(getStrokeMaterialRefCount(a.key)).toBe(2);
    expect(getToolTextureRefCount('chalk')).toBe(2);

    const disposeMatSpy = vi.spyOn(a.material, 'dispose');
    const alphaTex = (a.material as { alphaMap?: { dispose: () => void } }).alphaMap;
    if (alphaTex) {
      const origDispose = alphaTex.dispose.bind(alphaTex);
      alphaTex.dispose = () => {
        disposeTexSpy();
        origDispose();
      };
    }

    releaseStrokeMaterial(a.key);
    expect(disposeMatSpy).not.toHaveBeenCalled();
    expect(disposeTexSpy).not.toHaveBeenCalled();

    releaseStrokeMaterial(b.key);
    expect(disposeMatSpy).toHaveBeenCalledTimes(1);
    expect(disposeTexSpy).not.toHaveBeenCalled();

    releaseStrokeMaterial(c.key);
    expect(disposeTexSpy).toHaveBeenCalledTimes(1);

    delete (globalThis as Record<string, unknown>).document;
  });

  it('commits direct board text editing as a single undo step and persists rich arrow styles across reload', () => {
    const store = installMockLocalStorage();

    const tb = useDrawingsStore.getState().commitTextBox({
      x: 0,
      y: 0,
      width: 3,
      height: 1.2,
    })!;
    expect(useDrawingsStore.getState().editingTextBoxId).toBe(tb.id);
    const pastAfterSpawn = useDrawingsStore.getState().past.length;

    // Live drafts update board text without spamming undo stack per keystroke
    useDrawingsStore.getState().updateTextBoxDraftLive(tb.id, 'D');
    useDrawingsStore.getState().updateTextBoxDraftLive(tb.id, 'Direct text', 1.6);
    expect(useDrawingsStore.getState().past.length).toBe(pastAfterSpawn);

    useDrawingsStore.getState().finishEditingTextBox(tb.id, 'Direct text');
    expect(useDrawingsStore.getState().editingTextBoxId).toBeNull();
    expect(useDrawingsStore.getState().past.length).toBe(pastAfterSpawn + 1);

    // Rich curved + dashed + double-headed arrow persists cleanly
    const richArrow = useDrawingsStore.getState().commitArrow({
      x1: -2,
      y1: 0,
      x2: 2,
      y2: 2,
      color: '#5A94CC',
      strokeWidth: 0.11,
      routeStyle: 'curved',
      lineStyle: 'dashed',
      startHead: 'open',
      endHead: 'filled',
    })!;

    expect(store[DRAWINGS_STORAGE_KEY]).toBeTruthy();

    useDrawingsStore.setState({ annotations: [], past: [], future: [] });
    useDrawingsStore.getState().hydrateDrawings();

    const reloadedArrow = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === richArrow.id);
    expect(reloadedArrow?.kind).toBe('arrow');
    if (reloadedArrow?.kind === 'arrow') {
      expect(reloadedArrow.routeStyle).toBe('curved');
      expect(reloadedArrow.lineStyle).toBe('dashed');
      expect(reloadedArrow.startHead).toBe('open');
      expect(reloadedArrow.endHead).toBe('filled');
    }
  });

  it('syncs arrows bound to live Sticky Notes across movement and clears bindings on note deletion', () => {
    installMockLocalStorage();
    useNotesStore.setState({ notes: [], selectedNoteId: null, editingNoteId: null });
    const noteId = useNotesStore.getState().createNoteAt(-3, 1, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(noteId, 'Evidence');
    const note = useNotesStore.getState().notes.find((n) => n.id === noteId)!;

    const snap = findMagneticAttachment(note.x + 1.2, note.y, [], 0.6)!;
    expect(snap.targetKind).toBe('note');
    expect(snap.targetId).toBe(note.id);

    const arrow = useDrawingsStore.getState().commitArrow({
      x1: snap.x,
      y1: snap.y,
      x2: 4,
      y2: -1,
      color: '#D95B4E',
      strokeWidth: 0.05,
      startBinding: snap.binding,
    })!;

    // Moving the Sticky Note updates the connected arrow start point automatically
    const prevX1 = arrow.x1;
    useNotesStore.getState().moveNoteTo(note.id, 1, 2, DEFAULT_BOUNDS);
    const movedArrow = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === arrow.id);
    expect(movedArrow?.kind === 'arrow' && movedArrow.x1).not.toBeCloseTo(prevX1, 2);

    // Deleting the Sticky Note cleanly detaches startBinding while preserving the arrow
    const frozenX1 = movedArrow?.kind === 'arrow' ? movedArrow.x1 : 0;
    useNotesStore.getState().deleteNote(note.id);
    const detachedArrow = useDrawingsStore
      .getState()
      .annotations.find((a) => a.id === arrow.id);
    expect(detachedArrow?.kind).toBe('arrow');
    if (detachedArrow?.kind === 'arrow') {
      expect(detachedArrow.startBinding).toBeNull();
      expect(detachedArrow.x1).toBeCloseTo(frozenX1, 5);
    }
  });
});
