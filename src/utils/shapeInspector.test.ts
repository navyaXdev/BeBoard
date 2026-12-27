import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import shapeInspectorSource from '../components/ui/ShapeInspector.tsx?raw';
import shapeColorControlSource from '../components/ui/ShapeColorControl.tsx?raw';
import { useShapesStore } from '../store/useShapesStore';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  BUILT_IN_SHAPES,
  MAX_SHAPE_EXTENT,
  MIN_SHAPE_EXTENT,
  getShapeDefinition,
  shapeSupportsBackground,
} from '../types/shape';
import { getBuiltInShapeIconPaths } from './shapeGeometry';

const TEST_BOUNDS = { ...DEFAULT_BOUNDS };

function installMockStorage() {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
  vi.stubGlobal('window', { localStorage: storage });
}

describe('ShapeInspector compatibility across all 20 built-in shapes and custom SVG', () => {
  beforeEach(() => {
    installMockStorage();
    useShapesStore.setState({
      shapes: [],
      customShapes: [],
      past: [],
      future: [],
      selectedShapeId: null,
      statusMessage: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    useShapesStore.setState({
      shapes: [],
      customShapes: [],
      past: [],
      future: [],
      selectedShapeId: null,
      statusMessage: null,
    });
  });

  it('produces valid header icon paths and proper Fill/Background/Corner/Flip rules for all 20 shapes', () => {
    expect(BUILT_IN_SHAPES).toHaveLength(20);

    for (const def of BUILT_IN_SHAPES) {
      const icon = getBuiltInShapeIconPaths(def.kind);
      expect(icon.strokePaths.length).toBeGreaterThan(0);

      const created = useShapesStore
        .getState()
        .createBuiltInShape(def.kind, 0, 0, TEST_BOUNDS);
      expect(created).not.toBeNull();
      expect(shapeSupportsBackground(created!)).toBe(false);

      if (def.kind === 'bracket') {
        expect(def.supportsFill).toBe(false);
        expect(created!.fillColor).toBeNull();
        // Store must refuse setting fillColor on outline-only bracket
        useShapesStore
          .getState()
          .updateShapeStyle(created!.id, { fillColor: '#B3261E' }, TEST_BOUNDS);
        const after = useShapesStore
          .getState()
          .shapes.find((s) => s.id === created!.id)!;
        expect(after.fillColor).toBeNull();
      } else {
        expect(def.supportsFill).toBe(true);
      }

      if (def.kind === 'rounded-rectangle' || def.kind === 'speech-bubble') {
        expect(def.supportsCornerRadius).toBe(true);
      }
    }
  });

  it('supports independent Fill, Background, and Border colors on custom SVG shapes', () => {
    const upload = useShapesStore
      .getState()
      .uploadCustomSvg(
        'Badge.svg',
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/></svg>'
      );
    expect(upload.ok).toBe(true);
    if (!upload.ok) return;

    const custom = useShapesStore
      .getState()
      .createCustomShape(upload.asset.id, 0, 0, TEST_BOUNDS);
    expect(custom).not.toBeNull();
    expect(shapeSupportsBackground(custom!)).toBe(true);

    useShapesStore.getState().updateShapeStyle(
      custom!.id,
      {
        fillColor: '#3D7BB8',
        backgroundColor: '#EADBB8',
        strokeColor: '#2B2118',
      },
      TEST_BOUNDS
    );

    const updated = useShapesStore
      .getState()
      .shapes.find((s) => s.id === custom!.id)!;
    expect(updated.fillColor).toBe('#3D7BB8');
    expect(updated.backgroundColor).toBe('#EADBB8');
    expect(updated.strokeColor).toBe('#2B2118');
  });
});

describe('ShapeInspector functional controls and safety', () => {
  beforeEach(() => {
    installMockStorage();
    useShapesStore.setState({
      shapes: [],
      customShapes: [],
      past: [],
      future: [],
      selectedShapeId: null,
      statusMessage: null,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves aspect-ratio lock, rotation, border styles, invalid color protection, and bracket flip', () => {
    const rect = useShapesStore
      .getState()
      .createBuiltInShape('rectangle', 0, 0, TEST_BOUNDS)!;

    // Invalid HEX never corrupts current color
    useShapesStore
      .getState()
      .updateShapeStyle(rect.id, { strokeColor: 'not-a-hex' }, TEST_BOUNDS);
    expect(
      useShapesStore.getState().shapes.find((s) => s.id === rect.id)!.strokeColor
    ).toBe(rect.strokeColor);

    // Aspect-ratio lock recalculates height proportionally when only width changes
    useShapesStore
      .getState()
      .updateShapeStyle(rect.id, { width: 4, height: 2, lockAspect: true }, TEST_BOUNDS);
    useShapesStore
      .getState()
      .updateShapeStyle(rect.id, { width: 6 }, TEST_BOUNDS);
    const scaled = useShapesStore.getState().shapes.find((s) => s.id === rect.id)!;
    expect(scaled.width).toBeCloseTo(6, 2);
    expect(scaled.height).toBeCloseTo(3, 2);

    // Single-history-step slider drag simulation (recordHistory: true once, then false)
    const pastBeforeDrag = useShapesStore.getState().past.length;
    useShapesStore
      .getState()
      .updateShapeStyle(rect.id, { opacity: 0.9 }, undefined, { recordHistory: true });
    useShapesStore
      .getState()
      .updateShapeStyle(rect.id, { opacity: 0.7 }, undefined, { recordHistory: false });
    useShapesStore
      .getState()
      .updateShapeStyle(rect.id, { opacity: 0.5 }, undefined, { recordHistory: false });
    expect(useShapesStore.getState().past.length).toBe(pastBeforeDrag + 1);
    expect(useShapesStore.getState().shapes.find((s) => s.id === rect.id)!.opacity).toBe(0.5);

    // One undo jumps straight back to pre-drag opacity (1.0)
    useShapesStore.getState().undo();
    expect(useShapesStore.getState().shapes.find((s) => s.id === rect.id)!.opacity).toBe(1);

    // Redo restores 0.5 cleanly
    useShapesStore.getState().redo();
    expect(useShapesStore.getState().shapes.find((s) => s.id === rect.id)!.opacity).toBe(0.5);

    // Border dash update
    useShapesStore
      .getState()
      .updateShapeStyle(rect.id, { strokeDash: 'dashed' }, TEST_BOUNDS);
    expect(
      useShapesStore.getState().shapes.find((s) => s.id === rect.id)!.strokeDash
    ).toBe('dashed');

    // Bracket flip rotates by 180 degrees
    const bracket = useShapesStore
      .getState()
      .createBuiltInShape('bracket', 2, 0, TEST_BOUNDS)!;
    useShapesStore.getState().flipShapeDirection(bracket.id);
    const flipped = useShapesStore
      .getState()
      .shapes.find((s) => s.id === bracket.id)!;
    expect(Math.abs(flipped.rotation)).toBeCloseTo(Math.PI, 4);

    // Locking blocks style edits and deletion until unlocked
    useShapesStore.getState().toggleShapeLock(bracket.id);
    expect(useShapesStore.getState().deleteShape(bracket.id)).toBe(false);
    useShapesStore.getState().toggleShapeLock(bracket.id);
    expect(useShapesStore.getState().deleteShape(bracket.id)).toBe(true);

    // Clamping sanity matches inspector limits
    expect(MIN_SHAPE_EXTENT).toBeGreaterThan(0);
    expect(MAX_SHAPE_EXTENT).toBeGreaterThan(MIN_SHAPE_EXTENT);
    expect(getShapeDefinition('circle').defaultAspectLocked).toBe(true);
  });
});

describe('ShapeInspector and ShapeColorControl UI layout contracts', () => {
  it('organizes sections cleanly with pinned header, buffered inputs, dash previews, and scrollable flex layout', () => {
    expect(shapeInspectorSource).toContain('ShapeHeaderPreview');
    expect(shapeInspectorSource).toContain('BufferedNumberInput');
    expect(shapeInspectorSource).toContain('DashPreviewLine');
    expect(shapeInspectorSource).toContain('updateSliderStyle');
    expect(shapeInspectorSource).toContain('aria-label="Fill properties"');
    expect(shapeInspectorSource).toContain('aria-label="Border properties"');
    expect(shapeInspectorSource).toContain('aria-label="Geometry properties"');
    expect(shapeInspectorSource).toContain('aria-label="Layer order properties"');
    expect(shapeInspectorSource).toContain('max-h-[calc(100dvh-232px)]');
    expect(shapeInspectorSource).toContain('min-[1040px]:max-h-[calc(100dvh-208px)]');
    expect(shapeInspectorSource).toContain('overflow-y-auto');
    expect(shapeInspectorSource).toContain('overflow-x-hidden');
    expect(shapeInspectorSource).toContain('overscroll-contain');
    expect(shapeInspectorSource).toContain('min-h-0');
    expect(shapeInspectorSource).toContain('Flip Orientation');
    expect(shapeInspectorSource).toContain('Corner Roundness');
    expect(shapeInspectorSource).toContain('LayerOrderButtons');

    expect(shapeColorControlSource).toContain('role="alert"');
    expect(shapeColorControlSource).toContain('normalizeHexColor');
    expect(shapeColorControlSource).toContain('ring-offset-[var(--hud-paper)]');
    expect(shapeColorControlSource).toContain('h-[22px] w-[22px]');
  });
});
