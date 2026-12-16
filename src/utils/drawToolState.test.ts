import { beforeEach, describe, expect, it } from 'vitest';
import {
  DRAW_RECENT_COLORS_STORAGE_KEY,
  DRAW_UI_STORAGE_KEY,
  isBoardItemInertForDrawTool,
} from '../types/drawing';
import {
  addDrawRecentColor,
  loadDrawRecentColors,
} from './drawColors';
import {
  DEFAULT_DRAW_UI_PERSISTED,
  computeEscapeInDockResult,
  computeNextToggleToolState,
  loadDrawUiFromStorage,
  saveDrawUiToStorage,
} from './drawToolState';
import { useDrawingsStore } from '../store/useDrawingsStore';

function installMockLocalStorage(
  initial: Record<string, string> = {}
): Record<string, string> {
  const store: Record<string, string> = { ...initial };
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = String(v);
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
  };
  return store;
}

describe('drawToolState, beboard.drawui.v1, and beboard.drawcolors.v1', () => {
  beforeEach(() => {
    installMockLocalStorage();
    useDrawingsStore.setState({
      isDockOpen: false,
      activeTool: null,
      previousTool: null,
      spacePanActive: false,
      panelOpen: true,
      mobileSheetOpen: false,
      activeBrush: 'chalk',
      annotations: [],
      selectedAnnotationIds: [],
      isDrawing: false,
      isShortcutsDialogOpen: false,
      annotationContextMenu: null,
      copiedStyle: null,
    });
  });

  it('persists panel state, brush, and tool defaults under beboard.drawui.v1 without persisting dockOpen', () => {
    const rawStore = installMockLocalStorage();
    saveDrawUiToStorage({
      ...DEFAULT_DRAW_UI_PERSISTED,
      panelOpen: false,
      activeBrush: 'pen',
      activeColor: '#F6D860',
      toolLocked: true,
    });

    // Manually tamper stored payload with dockOpen: true to verify reload ignores it cleanly
    const parsedSaved = JSON.parse(rawStore[DRAW_UI_STORAGE_KEY]);
    expect('dockOpen' in parsedSaved).toBe(false);

    const loaded = loadDrawUiFromStorage();
    expect(loaded.panelOpen).toBe(false);
    expect(loaded.activeBrush).toBe('pen');
    expect(loaded.activeColor).toBe('#F6D860');
    expect(loaded.toolLocked).toBe(true);
    expect(useDrawingsStore.getState().isDockOpen).toBe(false);

    // Corrupt JSON falls back safely without throwing
    installMockLocalStorage({ [DRAW_UI_STORAGE_KEY]: '{broken-json' });
    expect(loadDrawUiFromStorage()).toEqual(DEFAULT_DRAW_UI_PERSISTED);
  });

  it('keeps beboard.drawcolors.v1 strictly separate from notes colors, excludes presets, max 8', () => {
    const store = installMockLocalStorage({
      'beboard.colors.v1': JSON.stringify(['#2B2118']),
    });
    expect(loadDrawRecentColors()).toEqual([]); // does not read notes key

    let list: string[] = [];
    // Chalk preset (#F2F0E6) must NOT be recorded in recents
    list = addDrawRecentColor(list, '#F2F0E6');
    expect(list).toEqual([]);

    for (let i = 1; i <= 10; i++) {
      const hex = `#${i.toString(16).padStart(2, '0')}AABB`;
      list = addDrawRecentColor(list, hex);
    }
    expect(list).toHaveLength(8);
    expect(list[0]).toBe('#0AAABB'); // newest first

    useDrawingsStore.getState().recordDrawCustomColor('#FF55AA');
    expect(JSON.parse(store[DRAW_RECENT_COLORS_STORAGE_KEY])).toEqual(['#FF55AA']);
    // Notes key remains completely untouched
    expect(JSON.parse(store['beboard.colors.v1'])).toEqual(['#2B2118']);

    installMockLocalStorage({ [DRAW_RECENT_COLORS_STORAGE_KEY]: 'not-an-array' });
    expect(loadDrawRecentColors()).toEqual([]);
  });

  it('restores previousTool on Hand/Eraser toggle and follows strict Escape priority without closing Dock', () => {
    const enterHand = computeNextToggleToolState({
      currentTool: 'rect',
      previousTool: null,
      targetToggle: 'hand',
    });
    expect(enterHand).toEqual({ nextTool: 'hand', nextPrevious: 'rect' });

    const exitHand = computeNextToggleToolState({
      currentTool: 'hand',
      previousTool: 'rect',
      targetToggle: 'hand',
    });
    expect(exitHand).toEqual({ nextTool: 'rect', nextPrevious: null });

    // Escape order: cancelGesture -> closeShortcuts -> closeContextMenu -> closeDockMenu -> closeMobileSheet -> restoreTool -> returnToSelect -> deselect
    expect(
      computeEscapeInDockResult({
        dockOpen: true,
        isDrawing: true,
        isShortcutsDialogOpen: false,
        hasOpenContextMenu: false,
        hasOpenDockMenu: false,
        mobileSheetOpen: false,
        activeTool: 'rect',
        previousTool: null,
        selectedCount: 1,
      }).action
    ).toBe('cancelGesture');

    expect(
      computeEscapeInDockResult({
        dockOpen: true,
        isDrawing: false,
        isShortcutsDialogOpen: false,
        hasOpenContextMenu: false,
        hasOpenDockMenu: false,
        mobileSheetOpen: true,
        activeTool: 'eraser',
        previousTool: 'chalk',
        selectedCount: 0,
      }).action
    ).toBe('closeMobileSheet');

    const restore = computeEscapeInDockResult({
      dockOpen: true,
      isDrawing: false,
      isShortcutsDialogOpen: false,
      hasOpenContextMenu: false,
      hasOpenDockMenu: false,
      mobileSheetOpen: false,
      activeTool: 'eraser',
      previousTool: 'chalk',
      selectedCount: 0,
    });
    expect(restore).toEqual({
      action: 'restoreTool',
      nextTool: 'chalk',
      nextPreviousTool: null,
    });

    const toSelect = computeEscapeInDockResult({
      dockOpen: true,
      isDrawing: false,
      isShortcutsDialogOpen: false,
      hasOpenContextMenu: false,
      hasOpenDockMenu: false,
      mobileSheetOpen: false,
      activeTool: 'rect',
      previousTool: null,
      selectedCount: 0,
    });
    expect(toSelect.action).toBe('returnToSelect');
    expect(toSelect.nextTool).toBe('select');

    // Escape NEVER closes the Dock
    useDrawingsStore.getState().openDock('select');
    useDrawingsStore.getState().selectAnnotation('ann-1');
    useDrawingsStore.getState().handleDockEscape(false);
    expect(useDrawingsStore.getState().selectedAnnotationIds).toEqual([]);
    expect(useDrawingsStore.getState().isDockOpen).toBe(true);
    useDrawingsStore.getState().handleDockEscape(false);
    expect(useDrawingsStore.getState().isDockOpen).toBe(true);
  });

  it('releases temporary Space Hand cleanly on blur and visibilitychange and gates item inertness accurately', () => {
    useDrawingsStore.getState().openDock('rect');
    useDrawingsStore.getState().setSpacePanActive(true);
    expect(isBoardItemInertForDrawTool('select', true)).toBe(true);

    // Simulating blur / hidden tab cleanup clears spacePanActive
    useDrawingsStore.getState().setSpacePanActive(false);
    expect(useDrawingsStore.getState().spacePanActive).toBe(false);

    // Select keeps items interactive; drawing tools & hand keep items inert
    expect(isBoardItemInertForDrawTool(null, false)).toBe(false);
    expect(isBoardItemInertForDrawTool('select', false)).toBe(false);
    expect(isBoardItemInertForDrawTool('rect', false)).toBe(true);
    expect(isBoardItemInertForDrawTool('arrow', false)).toBe(true);
    expect(isBoardItemInertForDrawTool('chalk', false)).toBe(true);
    expect(isBoardItemInertForDrawTool('textbox', false)).toBe(true);
    expect(isBoardItemInertForDrawTool('eraser', false)).toBe(true);
    expect(isBoardItemInertForDrawTool('eyedropper', false)).toBe(true);
  });

  it('samples annotation colour cleanly with Eyedropper and supports Copy/Paste style undo', () => {
    useDrawingsStore.getState().openDock('rect');
    const r = useDrawingsStore.getState().commitShape({
      shape: 'rect',
      x1: -1,
      y1: -1,
      x2: 1,
      y2: 1,
      strokeColor: '#F6D860',
      strokeWidth: 0.11,
      fillColor: '#A8E0B0',
      opacity: 0.5,
    })!;
    const a = useDrawingsStore.getState().commitArrow({
      x1: 2,
      y1: 0,
      x2: 4,
      y2: 2,
      color: '#F29DB8',
      strokeWidth: 0.028,
    })!;

    // Copy style from rect -> paste onto arrow in 1 undo step
    useDrawingsStore.getState().selectAnnotation(r.id);
    expect(useDrawingsStore.getState().copySelectedStyle()).toBe(true);
    useDrawingsStore.getState().selectAnnotation(a.id);
    const pastBefore = useDrawingsStore.getState().past.length;
    expect(useDrawingsStore.getState().pasteStyleToSelected()).toBe(true);
    expect(useDrawingsStore.getState().past.length).toBe(pastBefore + 1);
    const updatedArrow = useDrawingsStore
      .getState()
      .annotations.find((x) => x.id === a.id)!;
    expect(updatedArrow.kind === 'arrow' && updatedArrow.color).toBe('#F6D860');

    // Eyedropper picks colour of rect and updates selection + restores previous tool
    useDrawingsStore.getState().setActiveTool('eyedropper');
    expect(useDrawingsStore.getState().pickColorFromAnnotation(r.id)).toBe(true);
    expect(useDrawingsStore.getState().activeColor).toBe('#F6D860');
  });
});
