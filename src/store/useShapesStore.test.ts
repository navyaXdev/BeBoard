import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import { NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import {
  BUILT_IN_SHAPES,
  CUSTOM_SHAPES_STORAGE_KEY,
  MAX_SVG_FILE_BYTES,
  SHAPES_STORAGE_KEY,
} from '../types/shape';
import { buildLayersPanelRows } from '../utils/layersPanelModel';
import { normalizeHexColor } from '../utils/noteColors';
import { buildBuiltInShapeGeometries, getBuiltInShapeIconPaths } from '../utils/shapeGeometry';
import { computeShapesPopoverLayout } from '../utils/shapePopoverLayout';
import { getShapeSvgTextureKey } from '../utils/shapeTextures';
import { buildStyledSvgMarkup, validateAndSanitizeSvg } from '../utils/svgShapeSanitizer';
import { resetZOrderWatermarkForTests } from '../utils/zOrder';
import { useBoardStore } from './useBoardStore';
import { useLayerHistoryStore } from './useLayerHistoryStore';
import { useNotesStore } from './useNotesStore';
import { useShapesStore } from './useShapesStore';

function installMockStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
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
  } as Storage;
  vi.stubGlobal('window', { localStorage: storage });
  return map;
}

const VALID_CUSTOM_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><path d="M10 10 L190 10 L100 90 Z" /></svg>';

describe('BeBoard Shape System — 20 built-ins, custom SVG security, properties, layers & persistence', () => {
  beforeEach(() => {
    installMockStorage();
    resetZOrderWatermarkForTests();
    useLayerHistoryStore.getState().clear();
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
      draggingHandle: null,
      dragStartBounds: null,
    });
    useNotesStore.setState({
      notes: [],
      selectedNoteId: null,
      editingNoteId: null,
      draggingNoteId: null,
    });
    useShapesStore.setState({
      shapes: [],
      customShapes: [],
      past: [],
      future: [],
      metadataParsedOk: true,
      customMetadataParsedOk: true,
      selectedShapeId: null,
      draggingShapeId: null,
      transformingShapeId: null,
      gestureBeforeSnapshot: null,
      isShapesPopoverOpen: false,
      statusMessage: null,
    });
  });

  it('defines all 20 built-in shapes with valid 3D vector geometries and SVG selector icons', () => {
    expect(BUILT_IN_SHAPES).toHaveLength(20);
    const expectedKinds = [
      'rectangle',
      'rounded-rectangle',
      'circle',
      'ellipse',
      'triangle',
      'right-triangle',
      'diamond',
      'parallelogram',
      'trapezoid',
      'pentagon',
      'hexagon',
      'octagon',
      'star-5',
      'star-6',
      'line',
      'single-arrow',
      'double-arrow',
      'curved-arrow',
      'speech-bubble',
      'bracket',
    ];
    expect(BUILT_IN_SHAPES.map((s) => s.kind)).toEqual(expectedKinds);

    for (const def of BUILT_IN_SHAPES) {
      const geoms = buildBuiltInShapeGeometries(
        def.kind,
        def.defaultWidth,
        def.defaultHeight,
        {
          strokeWidth: 0.06,
          strokeDash: 'solid',
          cornerRadiusRatio: 0.18,
          arrowheadScale: 1,
          curveAmount: 0.35,
        }
      );
      if (def.supportsFill) {
        expect(geoms.fillGeom).not.toBeNull();
      } else {
        expect(geoms.fillGeom).toBeNull();
      }
      expect(geoms.strokeGeom).not.toBeNull();
      if (def.isArrow) {
        expect(geoms.arrowheadGeom).not.toBeNull();
      }
      geoms.fillGeom?.dispose();
      geoms.strokeGeom?.dispose();
      geoms.arrowheadGeom?.dispose();
      geoms.outlineLoopGeom.dispose();

      const icon = getBuiltInShapeIconPaths(def.kind);
      expect(icon.strokePaths.length).toBeGreaterThan(0);
    }
  });

  it('creates, updates styles/lines, duplicates, locks/unlocks, and deletes shapes with full undo/redo', () => {
    const created = useShapesStore
      .getState()
      .createBuiltInShape('curved-arrow', 2.0, -1.0, DEFAULT_BOUNDS)!;
    expect(created).not.toBeNull();
    expect(created.builtInKind).toBe('curved-arrow');
    expect(created.fillColor).toBeNull(); // line/arrow stays stroke-only

    // Update line-specific properties & rotation
    useShapesStore.getState().updateShapeStyle(created.id, {
      strokeColor: '#B3261E',
      strokeWidth: 0.12,
      strokeDash: 'dashed',
      arrowheadScale: 1.5,
      curveAmount: 0.5,
      opacity: 0.85,
      rotation: Math.PI / 6,
    });
    const styled = useShapesStore.getState().shapes.find((s) => s.id === created.id)!;
    expect(styled.strokeColor).toBe('#B3261E');
    expect(styled.strokeDash).toBe('dashed');
    expect(styled.arrowheadScale).toBe(1.5);
    expect(styled.curveAmount).toBe(0.5);
    expect(styled.opacity).toBe(0.85);

    // Flip direction negates curve bend
    useShapesStore.getState().flipShapeDirection(created.id);
    expect(useShapesStore.getState().shapes[0].curveAmount).toBe(-0.5);

    // Move & transform gestures batch into undo history cleanly
    useShapesStore.getState().startShapeDrag(created.id);
    useShapesStore.getState().moveShapeTo(created.id, 3.2, 1.4, DEFAULT_BOUNDS);
    useShapesStore.getState().endShapeDrag();
    expect(useShapesStore.getState().shapes[0].x).toBeCloseTo(3.2, 4);
    expect(useShapesStore.getState().shapes[0].y).toBeCloseTo(1.4, 4);

    // Lock prevents movement/deletion until unlocked
    useShapesStore.getState().toggleShapeLock(created.id);
    expect(useShapesStore.getState().shapes[0].locked).toBe(true);
    expect(useShapesStore.getState().deleteShape(created.id)).toBe(false);
    expect(useShapesStore.getState().shapes).toHaveLength(1);

    // Duplicate creates unlocked copy with offset inside board
    const dup = useShapesStore.getState().duplicateShape(created.id, DEFAULT_BOUNDS)!;
    expect(dup).not.toBeNull();
    expect(dup.locked).toBe(false);
    expect(dup.strokeColor).toBe('#B3261E');
    expect(useShapesStore.getState().shapes).toHaveLength(2);

    // Unlock & delete original
    useShapesStore.getState().toggleShapeLock(created.id);
    expect(useShapesStore.getState().deleteShape(created.id)).toBe(true);
    expect(useShapesStore.getState().shapes).toHaveLength(1);

    // Undo restores deleted shape, Redo deletes it again
    expect(useShapesStore.getState().undo()).toBe(true);
    expect(useShapesStore.getState().shapes).toHaveLength(2);
    expect(useShapesStore.getState().redo()).toBe(true);
    expect(useShapesStore.getState().shapes).toHaveLength(1);
  });

  it('rejects unsafe SVGs (scripts, event handlers, foreignObject, DTD, external URIs, oversized) and preserves aspect ratio', () => {
    const unsafeInputs = [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect onclick="evil()" width="10" height="10"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>html</div></foreignObject></svg>',
      '<!DOCTYPE svg [<!ENTITY xxe "bad">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(https://evil.example/a.svg)" d="M0 0 L10 10"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png" /></svg>',
      '<div>not svg</div>',
      '',
    ];

    for (const bad of unsafeInputs) {
      const res = validateAndSanitizeSvg(bad);
      expect(res.ok).toBe(false);
    }

    const oversized = useShapesStore
      .getState()
      .uploadCustomSvg('huge.svg', VALID_CUSTOM_SVG, MAX_SVG_FILE_BYTES + 1);
    expect(oversized.ok).toBe(false);

    // Valid custom SVG upload & placement preserves 2:1 viewBox aspect ratio
    const uploaded = useShapesStore
      .getState()
      .uploadCustomSvg('badge-icon.svg', VALID_CUSTOM_SVG);
    expect(uploaded.ok).toBe(true);
    if (!uploaded.ok) return;

    expect(uploaded.asset.aspect).toBeCloseTo(2.0, 4);
    const placed = useShapesStore
      .getState()
      .createCustomShape(uploaded.asset.id, 0, 0, DEFAULT_BOUNDS)!;
    expect(placed.lockAspect).toBe(true);
    expect(placed.width / placed.height).toBeCloseTo(2.0, 4);

    // Resizing width preserves aspect ratio automatically
    useShapesStore.getState().startShapeTransform(placed.id);
    useShapesStore.getState().resizeShapeTo(placed.id, 4.0, 9.0, DEFAULT_BOUNDS);
    useShapesStore.getState().endShapeTransform();
    const resized = useShapesStore.getState().shapes[0];
    expect(resized.width).toBeCloseTo(4.0, 3);
    expect(resized.height).toBeCloseTo(2.0, 3);

    // Style application emits clean fill/stroke attributes onto sanitized root
    const styledSvg = buildStyledSvgMarkup(uploaded.asset.svgMarkup, {
      fillColor: '#4F9D69',
      strokeColor: '#2B2118',
      strokeWidthRatio: 3,
    });
    expect(styledSvg).toContain('fill="#4F9D69"');
    expect(styledSvg).toContain('stroke="#2B2118"');
  });

  it('integrates shapes with shared Layers Panel, cross-object layer ordering, fixed world coords, and storage reload', () => {
    const storage = installMockStorage();

    const note: StickyNote = {
      id: 'n1',
      text: 'Clue',
      color: 'yellow',
      x: 0,
      y: 0,
      rotation: 0,
      zIndex: 1,
      createdAt: 10,
      ...NEW_NOTE_FORMAT,
      runs: [],
      blocks: [{ type: 'text', checked: false }],
    };
    useNotesStore.setState({ notes: [note] });

    const shape = useShapesStore
      .getState()
      .createBuiltInShape('circle', 3.5, -1.5, DEFAULT_BOUNDS)!;
    expect(shape.lockAspect).toBe(true);
    expect(shape.zIndex).toBeGreaterThan(note.zIndex);

    // Board resize keeps shape fixed world coordinates intact
    useBoardStore.getState().setDimensions(24, 14);
    expect(useShapesStore.getState().shapes[0].x).toBeCloseTo(shape.x, 4);
    expect(useShapesStore.getState().shapes[0].y).toBeCloseTo(shape.y, 4);

    // Reorder behind note & undo via useLayerHistoryStore
    useShapesStore.getState().selectShape(shape.id);
    expect(useLayerHistoryStore.getState().reorderSelected('back')).toBe(true);
    const rowsAfterBack = buildLayersPanelRows({
      notes: useNotesStore.getState().notes,
      photos: [],
      docs: [],
      docFiles: [],
      textBoxes: [],
      shapes: useShapesStore.getState().shapes,
      customShapes: useShapesStore.getState().customShapes,
    });
    expect(rowsAfterBack.map((r) => `${r.kind}:${r.id}`)).toEqual(['note:n1', `shape:${shape.id}`]);

    expect(useLayerHistoryStore.getState().undo()).toBe(true);
    const rowsAfterUndo = buildLayersPanelRows({
      notes: useNotesStore.getState().notes,
      photos: [],
      docs: [],
      docFiles: [],
      textBoxes: [],
      shapes: useShapesStore.getState().shapes,
      customShapes: useShapesStore.getState().customShapes,
    });
    expect(rowsAfterUndo.map((r) => `${r.kind}:${r.id}`)).toEqual([`shape:${shape.id}`, 'note:n1']);

    // Custom SVG & placed shapes reload cleanly from localStorage and drop tampered SVG payloads
    const up = useShapesStore
      .getState()
      .uploadCustomSvg('target.svg', VALID_CUSTOM_SVG);
    expect(up.ok).toBe(true);
    expect(storage.get(SHAPES_STORAGE_KEY)).toBeTruthy();
    expect(storage.get(CUSTOM_SHAPES_STORAGE_KEY)).toContain('<svg');

    // Inject malicious SVG entry into storage and confirm hydrate drops only the malicious asset
    const savedCustom = JSON.parse(storage.get(CUSTOM_SHAPES_STORAGE_KEY)!);
    savedCustom.push({
      id: 'evil-asset',
      name: 'Evil',
      format: 'svg',
      svgMarkup: '<svg><script>alert(9)</script></svg>',
      createdAt: 1,
    });
    storage.set(CUSTOM_SHAPES_STORAGE_KEY, JSON.stringify(savedCustom));

    useShapesStore.setState({ shapes: [], customShapes: [] });
    useShapesStore.getState().hydrateFromStorage();
    expect(useShapesStore.getState().shapes).toHaveLength(1);
    expect(useShapesStore.getState().customShapes).toHaveLength(1);
    expect(useShapesStore.getState().customShapes[0].name).toBe('target');
  });

  it('supports independent Fill, Background, and Border colors with HEX validation, transparency, undo/redo, and persistence', () => {
    installMockStorage();

    // HEX parsing & validation (reused shared helper)
    expect(normalizeHexColor('#f3a')).toBe('#FF33AA');
    expect(normalizeHexColor('1f6b43')).toBe('#1F6B43');
    expect(normalizeHexColor('#BADHEX')).toBeNull();
    expect(normalizeHexColor('')).toBeNull();

    // Built-in rectangle: Fill & Border change independently without inventing a fake background rectangle
    const rect = useShapesStore
      .getState()
      .createBuiltInShape('rectangle', -2.5, 1.5, DEFAULT_BOUNDS)!;
    const origPos = { x: rect.x, y: rect.y, w: rect.width, h: rect.height, r: rect.rotation, z: rect.zIndex };

    useShapesStore.getState().updateShapeStyle(rect.id, {
      fillColor: '#1f6b43',
      strokeColor: '#ff0',
      backgroundColor: '#334455', // should stay null because single-surface rect has no backing surface
    });
    const rectAfter = useShapesStore.getState().shapes.find((s) => s.id === rect.id)!;
    expect(rectAfter.fillColor).toBe('#1F6B43');
    expect(rectAfter.strokeColor).toBe('#FFFF00');
    expect(rectAfter.backgroundColor).toBeNull();

    // Transparent fill & border toggle independently
    useShapesStore.getState().updateShapeStyle(rect.id, { fillColor: null });
    expect(useShapesStore.getState().shapes.find((s) => s.id === rect.id)!.fillColor).toBeNull();
    expect(useShapesStore.getState().shapes.find((s) => s.id === rect.id)!.strokeColor).toBe('#FFFF00');

    // Position, size, rotation, and zIndex remain untouched
    expect(rectAfter.x).toBe(origPos.x);
    expect(rectAfter.y).toBe(origPos.y);
    expect(rectAfter.width).toBe(origPos.w);
    expect(rectAfter.height).toBe(origPos.h);
    expect(rectAfter.rotation).toBe(origPos.r);
    expect(rectAfter.zIndex).toBe(origPos.z);

    // Custom SVG supports all three colors independently
    const up = useShapesStore.getState().uploadCustomSvg('badge.svg', VALID_CUSTOM_SVG);
    expect(up.ok).toBe(true);
    if (!up.ok) return;

    const svgShape = useShapesStore
      .getState()
      .createCustomShape(up.asset.id, 1.2, -0.8, DEFAULT_BOUNDS)!;
    expect(svgShape.backgroundColor).toBeNull();

    useShapesStore.getState().updateShapeStyle(svgShape.id, { fillColor: '#123456' });
    useShapesStore.getState().updateShapeStyle(svgShape.id, { backgroundColor: '#EADBB8' });
    useShapesStore.getState().updateShapeStyle(svgShape.id, { strokeColor: '#B3261E' });

    let curSvg = useShapesStore.getState().shapes.find((s) => s.id === svgShape.id)!;
    expect(curSvg.fillColor).toBe('#123456');
    expect(curSvg.backgroundColor).toBe('#EADBB8');
    expect(curSvg.strokeColor).toBe('#B3261E');

    // Texture cache key differentiates fill, background, and stroke cleanly
    expect(
      getShapeSvgTextureKey(up.asset.id, '#123456', '#EADBB8', '#B3261E', 2, 1024)
    ).not.toBe(
      getShapeSvgTextureKey(up.asset.id, '#123456', null, '#B3261E', 2, 1024)
    );

    // Undo / Redo reverts border, then background without clobbering fill
    expect(useShapesStore.getState().undo()).toBe(true);
    curSvg = useShapesStore.getState().shapes.find((s) => s.id === svgShape.id)!;
    expect(curSvg.fillColor).toBe('#123456');
    expect(curSvg.backgroundColor).toBe('#EADBB8');
    expect(curSvg.strokeColor).toBe('#EADBB8'); // previous border

    expect(useShapesStore.getState().redo()).toBe(true);
    curSvg = useShapesStore.getState().shapes.find((s) => s.id === svgShape.id)!;
    expect(curSvg.strokeColor).toBe('#B3261E');

    // Reload persistence preserves all three colors cleanly
    useShapesStore.setState({ shapes: [], customShapes: [] });
    useShapesStore.getState().hydrateFromStorage();
    const reloaded = useShapesStore.getState().shapes.find((s) => s.id === svgShape.id)!;
    expect(reloaded.fillColor).toBe('#123456');
    expect(reloaded.backgroundColor).toBe('#EADBB8');
    expect(reloaded.strokeColor).toBe('#B3261E');
  });

  it('keeps ShapesPopover bounded inside visible viewport across desktop, tablet, mobile, and short heights', () => {
    const viewports = [
      { vw: 1920, vh: 1080, deckTop: 988, popW: 392 },
      { vw: 1366, vh: 768, deckTop: 680, popW: 392 },
      { vw: 768, vh: 1024, deckTop: 896, popW: 392 },
      { vw: 375, vh: 812, deckTop: 684, popW: 351 },
      { vw: 640, vh: 400, deckTop: 280, popW: 392 },
    ];

    for (const vp of viewports) {
      const layout = computeShapesPopoverLayout({
        viewportWidth: vp.vw,
        viewportHeight: vp.vh,
        popoverWidth: vp.popW,
        anchorRect: { left: vp.vw / 2 - 22, top: vp.deckTop + 10, width: 44, height: 44 },
        deckRect: { left: 12, top: vp.deckTop, width: vp.vw - 24, height: 68 },
        margin: 12,
      });

      const clampedW = Math.min(vp.popW, vp.vw - 24);
      expect(layout.left).toBeGreaterThanOrEqual(12);
      expect(layout.left + clampedW).toBeLessThanOrEqual(vp.vw - 12);
      expect(layout.bottom).toBeGreaterThanOrEqual(12);
      expect(layout.maxHeight).toBeGreaterThanOrEqual(180);
      expect(layout.maxHeight).toBeLessThanOrEqual(vp.vh - 24);
      // Top edge (vh - bottom - maxHeight) stays cleanly inside top margin >= 12px
      expect(vp.vh - layout.bottom - layout.maxHeight).toBeGreaterThanOrEqual(12);
    }
  });
});
