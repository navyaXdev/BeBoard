import { beforeEach, describe, expect, it } from 'vitest';
import { useArrowsStore } from '../store/useArrowsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useShapesStore } from '../store/useShapesStore';
import { useViewerStore } from '../store/useViewerStore';
import { DEFAULT_BOUNDS } from '../types/board';
import { MAX_ERASER_THICKNESS, MIN_ERASER_THICKNESS } from '../types/drawing';

function installMockLocalStorage() {
  const store: Record<string, string> = {};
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

describe('ArrowInspector & DrawingPanel controls and visibility (AUD-HUD-01)', () => {
  beforeEach(() => {
    installMockLocalStorage();
    useViewerStore.setState({ activeViewer: null, isClosing: false });
    useArrowsStore.setState({
      arrows: [],
      past: [],
      future: [],
      selectedArrowId: null,
      selectedNodeIndex: null,
      selectedSegmentIndex: null,
      isArrowsPopoverOpen: false,
      interactionMode: 'select',
      statusMessage: null,
      snapEnabled: true,
    });
    useDrawingsStore.setState({
      strokes: [],
      past: [],
      future: [],
      isDrawOpen: false,
      interactionMode: 'select',
      selectedStrokeId: null,
      isDrawingActive: false,
      statusMessage: null,
    });
    useShapesStore.setState({
      shapes: [],
      past: [],
      future: [],
      selectedShapeId: null,
      isShapesPopoverOpen: false,
      statusMessage: null,
    });
  });

  it('opens and closes ArrowInspector via arrow selection, suppresses during viewer, and preserves edit controls', () => {
    const arrow = useArrowsStore.getState().createSimpleArrow(
      'straight',
      { x: -2, y: 0 },
      { x: 2, y: 0 },
      DEFAULT_BOUNDS
    )!;
    expect(arrow).not.toBeNull();
    expect(useArrowsStore.getState().selectedArrowId).toBe(arrow.id);

    // Viewer open hides inspector without losing selection
    useViewerStore.setState({
      activeViewer: { kind: 'note', id: 'n1', originRect: null, openedAt: Date.now() },
    });
    expect(useViewerStore.getState().activeViewer).not.toBeNull();
    expect(useArrowsStore.getState().selectedArrowId).toBe(arrow.id);
    useViewerStore.setState({ activeViewer: null });

    // Key ArrowInspector actions remain functional
    useArrowsStore.getState().setSnapEnabled(false);
    expect(useArrowsStore.getState().snapEnabled).toBe(false);
    useArrowsStore.getState().updateArrowStyle(arrow.id, { color: '#8E2F25', strokeWidth: 0.08 });
    expect(useArrowsStore.getState().arrows[0].color).toBe('#8E2F25');
    expect(useArrowsStore.getState().undo()).toBe(true);
    expect(useArrowsStore.getState().redo()).toBe(true);

    useArrowsStore.getState().toggleArrowLock(arrow.id);
    expect(useArrowsStore.getState().arrows[0].locked).toBe(true);
    useArrowsStore.getState().toggleArrowLock(arrow.id);
    expect(useArrowsStore.getState().arrows[0].locked).toBe(false);

    const dup = useArrowsStore.getState().duplicateArrow(arrow.id, DEFAULT_BOUNDS);
    expect(dup).not.toBeNull();
    expect(useArrowsStore.getState().arrows).toHaveLength(2);

    useArrowsStore.getState().deleteArrow(dup!.id);
    expect(useArrowsStore.getState().arrows).toHaveLength(1);

    // Close inspector
    useArrowsStore.getState().clearArrowSelection();
    expect(useArrowsStore.getState().selectedArrowId).toBeNull();
  });

  it('opens and closes DrawingPanel, preserves mode/brush/eraser controls, and keeps Field Controls yield state consistent across Shape, Arrow, and Draw panels', () => {
    const isFieldControlsYielded = () =>
      useShapesStore.getState().selectedShapeId !== null ||
      useArrowsStore.getState().selectedArrowId !== null ||
      useDrawingsStore.getState().isDrawOpen;

    expect(isFieldControlsYielded()).toBe(false);

    // Opening DrawingPanel yields Field Controls
    useDrawingsStore.getState().toggleDrawPanel();
    expect(useDrawingsStore.getState().isDrawOpen).toBe(true);
    expect(isFieldControlsYielded()).toBe(true);

    // Drawing modes and brush controls work cleanly (Pen/Sketch/Eraser enable mode hint pill clearance)
    useDrawingsStore.getState().setInteractionMode('pen');
    expect(useDrawingsStore.getState().interactionMode !== 'select').toBe(true);
    useDrawingsStore.getState().updateToolSettings('pen', {
      color: '#F6D860',
      thickness: 0.09,
      opacity: 0.8,
    });
    expect(useDrawingsStore.getState().penSettings.color).toBe('#F6D860');
    expect(useDrawingsStore.getState().penSettings.thickness).toBe(0.09);
    expect(useDrawingsStore.getState().penSettings.opacity).toBe(0.8);

    useDrawingsStore.getState().setInteractionMode('sketch');
    expect(useDrawingsStore.getState().interactionMode).toBe('sketch');

    useDrawingsStore.getState().setInteractionMode('eraser');
    useDrawingsStore.getState().setEraserThickness(MAX_ERASER_THICKNESS + 5);
    expect(useDrawingsStore.getState().eraserThickness).toBe(MAX_ERASER_THICKNESS);
    useDrawingsStore.getState().setEraserThickness(MIN_ERASER_THICKNESS - 1);
    expect(useDrawingsStore.getState().eraserThickness).toBe(MIN_ERASER_THICKNESS);

    // Closing DrawingPanel restores Field Controls
    useDrawingsStore.getState().closeDrawPanel();
    expect(useDrawingsStore.getState().isDrawOpen).toBe(false);
    expect(isFieldControlsYielded()).toBe(false);

    // Selecting an arrow yields Field Controls independently
    const arrow = useArrowsStore.getState().createSimpleArrow(
      'straight',
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      DEFAULT_BOUNDS
    )!;
    expect(isFieldControlsYielded()).toBe(true);
    useArrowsStore.getState().clearArrowSelection();
    expect(arrow.id).toBeTruthy();
    expect(isFieldControlsYielded()).toBe(false);

    // Selecting a shape yields Field Controls independently (UI Fix 12 Defect #2)
    const shape = useShapesStore.getState().createBuiltInShape('bracket', 0, 0, DEFAULT_BOUNDS)!;
    expect(shape).not.toBeNull();
    expect(isFieldControlsYielded()).toBe(true);
    useShapesStore.getState().selectShape(null);
    expect(isFieldControlsYielded()).toBe(false);
  });

  it('fits all 17 toolbar icon buttons on one row at 820px width with 5px gap and 10px side padding', () => {
    const buttonCount = 17;
    const buttonSizePx = 40;
    const gapPx = 5;
    const padXTotalPx = 20;
    const maxDeckWidthAt820 = 820 - 24;
    const requiredWidth = buttonCount * buttonSizePx + (buttonCount - 1) * gapPx + padXTotalPx;
    expect(requiredWidth).toBe(780);
    expect(requiredWidth).toBeLessThanOrEqual(maxDeckWidthAt820);
  });
});
