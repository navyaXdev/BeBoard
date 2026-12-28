import { create } from 'zustand';
import type { BoardBounds } from '../types/board';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  BUILT_IN_SHAPE_MAP,
  type BoardShape,
  type BuiltInShapeKind,
  CUSTOM_SHAPES_STORAGE_KEY,
  type CustomShapeAsset,
  DEFAULT_SHAPE_BACKGROUND_COLOR,
  DEFAULT_SHAPE_FILL_COLOR,
  DEFAULT_SHAPE_STROKE_COLOR,
  DEFAULT_SHAPE_STROKE_WIDTH,
  MAX_BOARD_SHAPES,
  MAX_CUSTOM_SHAPE_ASSETS,
  MAX_SHAPE_EXTENT,
  MAX_SHAPE_STROKE_WIDTH,
  MIN_SHAPE_EXTENT,
  MIN_SHAPE_STROKE_WIDTH,
  SHAPES_STORAGE_KEY,
  type ShapeStrokeDash,
  getShapeDefinition,
  shapeSupportsBackground,
} from '../types/shape';
import { normalizeHexColor } from '../utils/noteColors';
import {
  RAISE_ON_INTERACT,
  allocateDuplicateLayerZ,
  allocateTopLayerZ,
  clearOtherLayerSelections,
  registerLayerStoreAdapter,
} from '../utils/layerOrder';
import {
  clampShapeSizeToBoard,
  clampShapeToBoard,
  findShapeSpawnPosition,
} from '../utils/shapeBounds';
import { validateAndSanitizeSvg } from '../utils/svgShapeSanitizer';
import { syncZOrderWatermark } from '../utils/zOrder';
import {
  emitConnectorObjectChanged,
  emitConnectorObjectDeleted,
  emitConnectorSnapshotDiff,
} from '../utils/connectorAnchors';

export const MAX_SHAPE_HISTORY = 50;

function createUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sanitizeShapeDash(raw: unknown): ShapeStrokeDash {
  if (raw === 'dashed' || raw === 'dotted' || raw === 'solid') return raw;
  return 'solid';
}

function sanitizeOptionalColor(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== 'string') return null;
  return normalizeHexColor(raw);
}

function cloneShape(shape: BoardShape): BoardShape {
  return { ...shape };
}

function cloneShapes(shapes: ReadonlyArray<BoardShape>): BoardShape[] {
  return shapes.map(cloneShape);
}

function shapesEqual(a: ReadonlyArray<BoardShape>, b: ReadonlyArray<BoardShape>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const sa = a[i];
    const sb = b[i];
    if (
      sa.id !== sb.id ||
      sa.shapeType !== sb.shapeType ||
      sa.builtInKind !== sb.builtInKind ||
      sa.customShapeId !== sb.customShapeId ||
      sa.label !== sb.label ||
      sa.x !== sb.x ||
      sa.y !== sb.y ||
      sa.width !== sb.width ||
      sa.height !== sb.height ||
      sa.rotation !== sb.rotation ||
      sa.fillColor !== sb.fillColor ||
      sa.backgroundColor !== sb.backgroundColor ||
      sa.strokeColor !== sb.strokeColor ||
      sa.strokeWidth !== sb.strokeWidth ||
      sa.opacity !== sb.opacity ||
      sa.strokeDash !== sb.strokeDash ||
      sa.arrowheadScale !== sb.arrowheadScale ||
      sa.curveAmount !== sb.curveAmount ||
      sa.cornerRadiusRatio !== sb.cornerRadiusRatio ||
      sa.lockAspect !== sb.lockAspect ||
      sa.locked !== sb.locked ||
      sa.zIndex !== sb.zIndex
    ) {
      return false;
    }
  }
  return true;
}

export function loadCustomShapesFromStorage(): {
  customShapes: CustomShapeAsset[];
  parsedOk: boolean;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { customShapes: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(CUSTOM_SHAPES_STORAGE_KEY);
    if (raw === null) {
      return { customShapes: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { customShapes: [], parsedOk: false };
    }

    const valid: CustomShapeAsset[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (
        typeof obj.id !== 'string' ||
        !obj.id ||
        seen.has(obj.id) ||
        typeof obj.name !== 'string' ||
        typeof obj.svgMarkup !== 'string'
      ) {
        continue;
      }

      // Always re-verify and sanitize stored SVG markup on hydrate
      const sanitized = validateAndSanitizeSvg(obj.svgMarkup);
      if (!sanitized.ok) continue;

      seen.add(obj.id);
      valid.push({
        id: obj.id,
        name: obj.name.trim().slice(0, 48) || 'Custom SVG',
        format: 'svg',
        svgMarkup: sanitized.svgMarkup,
        viewBoxMinX: sanitized.viewBoxMinX,
        viewBoxMinY: sanitized.viewBoxMinY,
        viewBoxWidth: sanitized.viewBoxWidth,
        viewBoxHeight: sanitized.viewBoxHeight,
        aspect: sanitized.aspect,
        createdAt:
          typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
            ? obj.createdAt
            : Date.now(),
      });
      if (valid.length >= MAX_CUSTOM_SHAPE_ASSETS) break;
    }
    return { customShapes: valid, parsedOk: true };
  } catch {
    return { customShapes: [], parsedOk: false };
  }
}

export function loadShapesFromStorage(): {
  shapes: BoardShape[];
  parsedOk: boolean;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { shapes: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(SHAPES_STORAGE_KEY);
    if (raw === null) {
      return { shapes: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { shapes: [], parsedOk: false };
    }

    const valid: BoardShape[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (
        typeof obj.id !== 'string' ||
        !obj.id ||
        seen.has(obj.id) ||
        typeof obj.x !== 'number' ||
        !Number.isFinite(obj.x) ||
        typeof obj.y !== 'number' ||
        !Number.isFinite(obj.y) ||
        typeof obj.width !== 'number' ||
        !Number.isFinite(obj.width) ||
        typeof obj.height !== 'number' ||
        !Number.isFinite(obj.height)
      ) {
        continue;
      }

      const shapeType = obj.shapeType === 'custom' ? 'custom' : 'builtin';
      const builtInKind =
        shapeType === 'builtin' &&
        typeof obj.builtInKind === 'string' &&
        obj.builtInKind in BUILT_IN_SHAPE_MAP
          ? (obj.builtInKind as BuiltInShapeKind)
          : shapeType === 'builtin'
            ? 'rectangle'
            : undefined;
      const customShapeId =
        shapeType === 'custom' && typeof obj.customShapeId === 'string' && obj.customShapeId
          ? obj.customShapeId
          : undefined;
      if (shapeType === 'custom' && !customShapeId) continue;

      const def = shapeType === 'builtin' ? getShapeDefinition(builtInKind) : null;
      const width = clamp(obj.width, MIN_SHAPE_EXTENT, MAX_SHAPE_EXTENT);
      const height = clamp(obj.height, MIN_SHAPE_EXTENT, MAX_SHAPE_EXTENT);
      const rotation =
        typeof obj.rotation === 'number' && Number.isFinite(obj.rotation)
          ? obj.rotation
          : 0;
      const zIndex =
        typeof obj.zIndex === 'number' && Number.isFinite(obj.zIndex)
          ? Math.max(1, Math.round(obj.zIndex))
          : valid.length + 1;
      const createdAt =
        typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
          ? obj.createdAt
          : Date.now();

      seen.add(obj.id);
      valid.push({
        id: obj.id,
        shapeType,
        builtInKind,
        customShapeId,
        label: typeof obj.label === 'string' ? obj.label.slice(0, 48) : undefined,
        x: obj.x,
        y: obj.y,
        width,
        height,
        rotation,
        fillColor:
          def && !def.supportsFill
            ? null
            : obj.fillColor === null
              ? null
              : sanitizeOptionalColor(obj.fillColor) ?? DEFAULT_SHAPE_FILL_COLOR,
        backgroundColor: shapeSupportsBackground({ shapeType })
          ? obj.backgroundColor === null || obj.backgroundColor === undefined
            ? null
            : sanitizeOptionalColor(obj.backgroundColor)
          : null,
        strokeColor:
          obj.strokeColor === null
            ? null
            : sanitizeOptionalColor(obj.strokeColor) ?? DEFAULT_SHAPE_STROKE_COLOR,
        strokeWidth:
          typeof obj.strokeWidth === 'number' && Number.isFinite(obj.strokeWidth)
            ? clamp(obj.strokeWidth, MIN_SHAPE_STROKE_WIDTH, MAX_SHAPE_STROKE_WIDTH)
            : DEFAULT_SHAPE_STROKE_WIDTH,
        opacity:
          typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
            ? clamp(obj.opacity, 0.1, 1)
            : 1,
        strokeDash: sanitizeShapeDash(obj.strokeDash),
        arrowheadScale:
          typeof obj.arrowheadScale === 'number' && Number.isFinite(obj.arrowheadScale)
            ? clamp(obj.arrowheadScale, 0.6, 2.0)
            : 1.0,
        curveAmount:
          typeof obj.curveAmount === 'number' && Number.isFinite(obj.curveAmount)
            ? clamp(obj.curveAmount, -0.6, 0.6)
            : 0.35,
        cornerRadiusRatio:
          typeof obj.cornerRadiusRatio === 'number' && Number.isFinite(obj.cornerRadiusRatio)
            ? clamp(obj.cornerRadiusRatio, 0, 0.45)
            : 0.18,
        lockAspect:
          typeof obj.lockAspect === 'boolean'
            ? obj.lockAspect
            : shapeType === 'custom'
              ? true
              : Boolean(def?.defaultAspectLocked),
        locked: typeof obj.locked === 'boolean' ? obj.locked : false,
        zIndex,
        createdAt,
      });

      if (valid.length >= MAX_BOARD_SHAPES) break;
    }

    syncZOrderWatermark(valid);
    return { shapes: valid, parsedOk: true };
  } catch {
    return { shapes: [], parsedOk: false };
  }
}

function saveShapesToStorage(shapes: ReadonlyArray<BoardShape>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(SHAPES_STORAGE_KEY, JSON.stringify(shapes));
  } catch {
    return false;
  }
}

function saveCustomShapesToStorage(assets: ReadonlyArray<CustomShapeAsset>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(CUSTOM_SHAPES_STORAGE_KEY, JSON.stringify(assets));
  } catch {
    return false;
  }
}

export type ShapeStyleUpdatePatch = Partial<
  Pick<
    BoardShape,
    | 'fillColor'
    | 'backgroundColor'
    | 'strokeColor'
    | 'strokeWidth'
    | 'opacity'
    | 'strokeDash'
    | 'arrowheadScale'
    | 'curveAmount'
    | 'cornerRadiusRatio'
    | 'lockAspect'
    | 'locked'
    | 'width'
    | 'height'
    | 'rotation'
    | 'label'
  >
>;

interface ShapesStoreState {
  shapes: BoardShape[];
  customShapes: CustomShapeAsset[];
  past: BoardShape[][];
  future: BoardShape[][];
  metadataParsedOk: boolean;
  customMetadataParsedOk: boolean;

  selectedShapeId: string | null;
  draggingShapeId: string | null;
  transformingShapeId: string | null;
  gestureBeforeSnapshot: BoardShape[] | null;
  isShapesPopoverOpen: boolean;
  statusMessage: string | null;

  setShapesPopoverOpen: (open: boolean) => void;
  toggleShapesPopover: () => void;
  clearStatusMessage: () => void;

  createBuiltInShape: (
    kind: BuiltInShapeKind,
    targetX: number,
    targetY: number,
    bounds: BoardBounds,
    occupiedPositions?: ReadonlyArray<{ x: number; y: number }>
  ) => BoardShape | null;

  uploadCustomSvg: (
    fileName: string,
    rawSvgText: string,
    byteLength?: number
  ) => { ok: true; asset: CustomShapeAsset } | { ok: false; error: string };

  deleteCustomShapeAsset: (assetId: string) => void;

  createCustomShape: (
    assetId: string,
    targetX: number,
    targetY: number,
    bounds: BoardBounds,
    occupiedPositions?: ReadonlyArray<{ x: number; y: number }>
  ) => BoardShape | null;

  selectShape: (id: string | null) => void;
  clearShapeSelection: () => void;

  startShapeDrag: (id: string) => void;
  moveShapeTo: (id: string, x: number, y: number, bounds: BoardBounds) => void;
  endShapeDrag: () => void;

  startShapeTransform: (id: string) => void;
  resizeShapeTo: (
    id: string,
    desiredW: number,
    desiredH: number,
    bounds: BoardBounds
  ) => void;
  rotateShapeTo: (id: string, rotationRad: number) => void;
  endShapeTransform: () => void;

  nudgeSelectedShape: (dx: number, dy: number, bounds: BoardBounds) => void;

  updateShapeStyle: (
    id: string,
    patch: ShapeStyleUpdatePatch,
    bounds?: BoardBounds,
    options?: { recordHistory?: boolean }
  ) => void;

  flipShapeDirection: (id: string) => void;
  toggleShapeLock: (id: string) => void;

  duplicateShape: (
    id: string,
    bounds: BoardBounds,
    occupiedPositions?: ReadonlyArray<{ x: number; y: number }>
  ) => BoardShape | null;

  deleteShape: (id: string) => boolean;

  undo: () => boolean;
  redo: () => boolean;

  renormalizeZIndices: (map: Map<string, number>) => boolean;
  applyShapesBatch: (
    shapes: ReadonlyArray<BoardShape>,
    options?: { persist?: boolean }
  ) => boolean;
  hydrateFromStorage: () => void;
}

const initialShapes = loadShapesFromStorage();
const initialCustom = loadCustomShapesFromStorage();

export const useShapesStore = create<ShapesStoreState>((set, get) => ({
  shapes: initialShapes.shapes,
  customShapes: initialCustom.customShapes,
  past: [],
  future: [],
  metadataParsedOk: initialShapes.parsedOk,
  customMetadataParsedOk: initialCustom.parsedOk,

  selectedShapeId: null,
  draggingShapeId: null,
  transformingShapeId: null,
  gestureBeforeSnapshot: null,
  isShapesPopoverOpen: false,
  statusMessage: null,

  setShapesPopoverOpen: (open) => set({ isShapesPopoverOpen: open }),
  toggleShapesPopover: () =>
    set((s) => ({ isShapesPopoverOpen: !s.isShapesPopoverOpen })),
  clearStatusMessage: () => set({ statusMessage: null }),

  createBuiltInShape: (kind, targetX, targetY, bounds, occupiedPositions = []) => {
    const s = get();
    if (s.shapes.length >= MAX_BOARD_SHAPES) {
      set({ statusMessage: `Shape limit reached (${MAX_BOARD_SHAPES} maximum).` });
      return null;
    }

    const def = getShapeDefinition(kind);
    const sized = clampShapeSizeToBoard(
      targetX,
      targetY,
      def.defaultWidth,
      def.defaultHeight,
      0,
      bounds,
      def.defaultAspectLocked,
      def.defaultWidth / def.defaultHeight
    );
    const pos = findShapeSpawnPosition(
      targetX,
      targetY,
      sized.width,
      sized.height,
      0,
      bounds,
      [...occupiedPositions, ...s.shapes.map((sh) => ({ x: sh.x, y: sh.y }))]
    );

    const created: BoardShape = {
      id: createUid('shape'),
      shapeType: 'builtin',
      builtInKind: def.kind,
      x: pos.x,
      y: pos.y,
      width: sized.width,
      height: sized.height,
      rotation: 0,
      fillColor: def.supportsFill ? DEFAULT_SHAPE_FILL_COLOR : null,
      backgroundColor: DEFAULT_SHAPE_BACKGROUND_COLOR,
      strokeColor: DEFAULT_SHAPE_STROKE_COLOR,
      strokeWidth: DEFAULT_SHAPE_STROKE_WIDTH,
      opacity: 1,
      strokeDash: 'solid',
      arrowheadScale: 1.0,
      curveAmount: 0.35,
      cornerRadiusRatio: 0.18,
      lockAspect: def.defaultAspectLocked,
      locked: false,
      zIndex: allocateTopLayerZ(s.shapes),
      createdAt: Date.now(),
    };

    const prevSnapshot = cloneShapes(s.shapes);
    const nextShapes = [...s.shapes, created];
    if (!saveShapesToStorage(nextShapes)) {
      set({ statusMessage: 'Could not save shape: browser storage is full.' });
      return null;
    }

    clearOtherLayerSelections('shape');
    set({
      shapes: nextShapes,
      past: [...s.past, prevSnapshot].slice(-MAX_SHAPE_HISTORY),
      future: [],
      selectedShapeId: created.id,
      statusMessage: null,
    });
    return created;
  },

  uploadCustomSvg: (fileName, rawSvgText, byteLength) => {
    const s = get();
    if (s.customShapes.length >= MAX_CUSTOM_SHAPE_ASSETS) {
      return {
        ok: false,
        error: `Custom SVG library limit reached (${MAX_CUSTOM_SHAPE_ASSETS} max). Delete an existing upload first.`,
      };
    }

    const res = validateAndSanitizeSvg(rawSvgText, byteLength);
    if (!res.ok) {
      return { ok: false, error: res.error };
    }

    const baseName = fileName.replace(/\.svg$/i, '').trim().slice(0, 48) || 'Custom SVG';
    const asset: CustomShapeAsset = {
      id: createUid('csvg'),
      name: baseName,
      format: 'svg',
      svgMarkup: res.svgMarkup,
      viewBoxMinX: res.viewBoxMinX,
      viewBoxMinY: res.viewBoxMinY,
      viewBoxWidth: res.viewBoxWidth,
      viewBoxHeight: res.viewBoxHeight,
      aspect: res.aspect,
      createdAt: Date.now(),
    };

    const nextAssets = [asset, ...s.customShapes];
    if (!saveCustomShapesToStorage(nextAssets)) {
      return {
        ok: false,
        error: 'Could not save custom SVG: browser storage is full.',
      };
    }

    set({ customShapes: nextAssets, statusMessage: null });
    return { ok: true, asset };
  },

  deleteCustomShapeAsset: (assetId) => {
    const nextAssets = get().customShapes.filter((a) => a.id !== assetId);
    saveCustomShapesToStorage(nextAssets);
    set({ customShapes: nextAssets });
  },

  createCustomShape: (assetId, targetX, targetY, bounds, occupiedPositions = []) => {
    const s = get();
    if (s.shapes.length >= MAX_BOARD_SHAPES) {
      set({ statusMessage: `Shape limit reached (${MAX_BOARD_SHAPES} maximum).` });
      return null;
    }

    const asset = s.customShapes.find((a) => a.id === assetId);
    if (!asset) return null;

    const baseW = asset.aspect >= 1 ? 2.8 : Math.max(1.2, 2.8 * asset.aspect);
    const baseH = baseW / asset.aspect;
    const sized = clampShapeSizeToBoard(
      targetX,
      targetY,
      baseW,
      baseH,
      0,
      bounds,
      true,
      asset.aspect
    );
    const pos = findShapeSpawnPosition(
      targetX,
      targetY,
      sized.width,
      sized.height,
      0,
      bounds,
      [...occupiedPositions, ...s.shapes.map((sh) => ({ x: sh.x, y: sh.y }))]
    );

    const created: BoardShape = {
      id: createUid('shape'),
      shapeType: 'custom',
      customShapeId: asset.id,
      label: asset.name,
      x: pos.x,
      y: pos.y,
      width: sized.width,
      height: sized.height,
      rotation: 0,
      fillColor: DEFAULT_SHAPE_FILL_COLOR,
      backgroundColor: DEFAULT_SHAPE_BACKGROUND_COLOR,
      strokeColor: DEFAULT_SHAPE_STROKE_COLOR,
      strokeWidth: DEFAULT_SHAPE_STROKE_WIDTH,
      opacity: 1,
      strokeDash: 'solid',
      arrowheadScale: 1.0,
      curveAmount: 0.35,
      cornerRadiusRatio: 0.18,
      lockAspect: true,
      locked: false,
      zIndex: allocateTopLayerZ(s.shapes),
      createdAt: Date.now(),
    };

    const prevSnapshot = cloneShapes(s.shapes);
    const nextShapes = [...s.shapes, created];
    if (!saveShapesToStorage(nextShapes)) {
      set({ statusMessage: 'Could not save custom shape: browser storage is full.' });
      return null;
    }

    clearOtherLayerSelections('shape');
    set({
      shapes: nextShapes,
      past: [...s.past, prevSnapshot].slice(-MAX_SHAPE_HISTORY),
      future: [],
      selectedShapeId: created.id,
      statusMessage: null,
    });
    return created;
  },

  selectShape: (id) => {
    if (!id) {
      set({ selectedShapeId: null });
      return;
    }
    const { shapes } = get();
    const target = shapes.find((sh) => sh.id === id);
    if (!target) return;

    if (!RAISE_ON_INTERACT) {
      set({ selectedShapeId: id });
      return;
    }

    const topZ = allocateTopLayerZ(shapes);
    const nextShapes = shapes.map((sh) =>
      sh.id === id ? { ...sh, zIndex: topZ } : sh
    );
    saveShapesToStorage(nextShapes);
    set({ shapes: nextShapes, selectedShapeId: id });
  },

  clearShapeSelection: () => set({ selectedShapeId: null }),

  startShapeDrag: (id) => {
    const { shapes } = get();
    const target = shapes.find((sh) => sh.id === id);
    if (!target) return;
    if (target.locked) {
      set({ selectedShapeId: id });
      return;
    }

    const snapshot = cloneShapes(shapes);
    let working = shapes;
    if (RAISE_ON_INTERACT) {
      const topZ = allocateTopLayerZ(shapes);
      working = shapes.map((sh) => (sh.id === id ? { ...sh, zIndex: topZ } : sh));
    }

    set({
      shapes: working,
      selectedShapeId: id,
      draggingShapeId: id,
      gestureBeforeSnapshot: snapshot,
    });
  },

  moveShapeTo: (id, x, y, bounds) => {
    set((s) => ({
      shapes: s.shapes.map((sh) => {
        if (sh.id !== id || sh.locked) return sh;
        const clamped = clampShapeToBoard(
          x,
          y,
          sh.width,
          sh.height,
          sh.rotation,
          bounds
        );
        return { ...sh, x: clamped.x, y: clamped.y };
      }),
    }));
    emitConnectorObjectChanged('shape', id);
  },

  endShapeDrag: () => {
    const { draggingShapeId, shapes, gestureBeforeSnapshot, past } = get();
    if (!draggingShapeId) return;
    const changed = gestureBeforeSnapshot
      ? !shapesEqual(gestureBeforeSnapshot, shapes)
      : false;
    if (changed && gestureBeforeSnapshot) {
      const saved = saveShapesToStorage(shapes);
      set({
        past: [...past, gestureBeforeSnapshot].slice(-MAX_SHAPE_HISTORY),
        future: [],
        draggingShapeId: null,
        gestureBeforeSnapshot: null,
        statusMessage: saved ? null : 'Could not save shape: browser storage is full.',
      });
    } else {
      set({
        shapes: gestureBeforeSnapshot ?? shapes,
        draggingShapeId: null,
        gestureBeforeSnapshot: null,
      });
      emitConnectorObjectChanged('shape', draggingShapeId);
    }
  },

  startShapeTransform: (id) => {
    const { shapes } = get();
    const target = shapes.find((sh) => sh.id === id);
    if (!target || target.locked) return;
    set({
      selectedShapeId: id,
      transformingShapeId: id,
      gestureBeforeSnapshot: cloneShapes(shapes),
    });
  },

  resizeShapeTo: (id, desiredW, desiredH, bounds) => {
    const { shapes, customShapes } = get();
    const target = shapes.find((sh) => sh.id === id);
    if (!target || target.locked) return;

    const customAsset =
      target.shapeType === 'custom' && target.customShapeId
        ? customShapes.find((a) => a.id === target.customShapeId)
        : undefined;
    const aspect = customAsset
      ? customAsset.aspect
      : target.height > 0
        ? target.width / target.height
        : 1;

    const sized = clampShapeSizeToBoard(
      target.x,
      target.y,
      desiredW,
      desiredH,
      target.rotation,
      bounds,
      target.lockAspect,
      aspect
    );

    set((s) => ({
      shapes: s.shapes.map((sh) =>
        sh.id === id
          ? {
              ...sh,
              width: sized.width,
              height: sized.height,
              x: sized.x,
              y: sized.y,
            }
          : sh
      ),
    }));
    emitConnectorObjectChanged('shape', id);
  },

  rotateShapeTo: (id, rotationRad) => {
    const normalized = Math.atan2(Math.sin(rotationRad), Math.cos(rotationRad));
    set((s) => ({
      shapes: s.shapes.map((sh) =>
        sh.id === id && !sh.locked ? { ...sh, rotation: normalized } : sh
      ),
    }));
    emitConnectorObjectChanged('shape', id);
  },

  endShapeTransform: () => {
    const { transformingShapeId, shapes, gestureBeforeSnapshot, past } = get();
    if (!transformingShapeId) return;
    const changed = gestureBeforeSnapshot
      ? !shapesEqual(gestureBeforeSnapshot, shapes)
      : false;
    if (changed && gestureBeforeSnapshot) {
      const saved = saveShapesToStorage(shapes);
      set({
        past: [...past, gestureBeforeSnapshot].slice(-MAX_SHAPE_HISTORY),
        future: [],
        transformingShapeId: null,
        gestureBeforeSnapshot: null,
        statusMessage: saved ? null : 'Could not save shape: browser storage is full.',
      });
    } else {
      set({
        shapes: gestureBeforeSnapshot ?? shapes,
        transformingShapeId: null,
        gestureBeforeSnapshot: null,
      });
      emitConnectorObjectChanged('shape', transformingShapeId);
    }
  },

  nudgeSelectedShape: (dx, dy, bounds) => {
    const { selectedShapeId, shapes, past } = get();
    if (!selectedShapeId) return;
    const target = shapes.find((sh) => sh.id === selectedShapeId);
    if (!target || target.locked) return;

    const clamped = clampShapeToBoard(
      target.x + dx,
      target.y + dy,
      target.width,
      target.height,
      target.rotation,
      bounds
    );
    if (Math.abs(clamped.x - target.x) < 1e-6 && Math.abs(clamped.y - target.y) < 1e-6) {
      return;
    }

    const prevSnapshot = cloneShapes(shapes);
    const nextShapes = shapes.map((sh) =>
      sh.id === selectedShapeId ? { ...sh, x: clamped.x, y: clamped.y } : sh
    );
    saveShapesToStorage(nextShapes);
    set({
      shapes: nextShapes,
      past: [...past, prevSnapshot].slice(-MAX_SHAPE_HISTORY),
      future: [],
    });
    emitConnectorObjectChanged('shape', selectedShapeId);
  },

  updateShapeStyle: (id, patch, bounds, options) => {
    const { shapes, customShapes, past } = get();
    const target = shapes.find((sh) => sh.id === id);
    if (!target) return;
    // Allow unlocking a locked shape, but block style/size edits while locked
    if (target.locked && patch.locked !== false) return;

    const recordHistory = options?.recordHistory ?? true;
    const def =
      target.shapeType === 'builtin'
        ? getShapeDefinition(target.builtInKind)
        : null;

    const nextLockAspect =
      patch.lockAspect !== undefined ? patch.lockAspect : target.lockAspect;
    const customAsset =
      target.shapeType === 'custom' && target.customShapeId
        ? customShapes.find((a) => a.id === target.customShapeId)
        : undefined;

    let nextW =
      patch.width !== undefined && Number.isFinite(patch.width)
        ? clamp(patch.width, MIN_SHAPE_EXTENT, MAX_SHAPE_EXTENT)
        : target.width;
    let nextH =
      patch.height !== undefined && Number.isFinite(patch.height)
        ? clamp(patch.height, MIN_SHAPE_EXTENT, MAX_SHAPE_EXTENT)
        : target.height;

    if (nextLockAspect) {
      const ratio =
        customAsset?.aspect ??
        (target.height > 0 ? target.width / target.height : 1);
      if (patch.width !== undefined && patch.height === undefined) {
        nextH = clamp(nextW / ratio, MIN_SHAPE_EXTENT, MAX_SHAPE_EXTENT);
      } else if (patch.height !== undefined && patch.width === undefined) {
        nextW = clamp(nextH * ratio, MIN_SHAPE_EXTENT, MAX_SHAPE_EXTENT);
      }
    }

    const nextRot =
      patch.rotation !== undefined && Number.isFinite(patch.rotation)
        ? Math.atan2(Math.sin(patch.rotation), Math.cos(patch.rotation))
        : target.rotation;

    let nextX = target.x;
    let nextY = target.y;
    if (bounds) {
      const clamped = clampShapeSizeToBoard(
        target.x,
        target.y,
        nextW,
        nextH,
        nextRot,
        bounds,
        false,
        1
      );
      nextW = clamped.width;
      nextH = clamped.height;
      nextX = clamped.x;
      nextY = clamped.y;
    }

    const nextFill =
      def && !def.supportsFill
        ? null
        : patch.fillColor !== undefined
          ? patch.fillColor === null
            ? null
            : sanitizeOptionalColor(patch.fillColor) ?? target.fillColor
          : target.fillColor;

    const nextBackground = !shapeSupportsBackground(target)
      ? null
      : patch.backgroundColor !== undefined
        ? patch.backgroundColor === null
          ? null
          : sanitizeOptionalColor(patch.backgroundColor) ?? target.backgroundColor
        : target.backgroundColor;

    const nextStroke =
      patch.strokeColor !== undefined
        ? patch.strokeColor === null
          ? null
          : sanitizeOptionalColor(patch.strokeColor) ?? target.strokeColor
        : target.strokeColor;

    const updated: BoardShape = {
      ...target,
      fillColor: nextFill,
      backgroundColor: nextBackground,
      strokeColor: nextStroke,
      strokeWidth:
        patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth)
          ? clamp(patch.strokeWidth, MIN_SHAPE_STROKE_WIDTH, MAX_SHAPE_STROKE_WIDTH)
          : target.strokeWidth,
      opacity:
        patch.opacity !== undefined && Number.isFinite(patch.opacity)
          ? clamp(patch.opacity, 0.1, 1)
          : target.opacity,
      strokeDash:
        patch.strokeDash !== undefined
          ? sanitizeShapeDash(patch.strokeDash)
          : target.strokeDash,
      arrowheadScale:
        patch.arrowheadScale !== undefined && Number.isFinite(patch.arrowheadScale)
          ? clamp(patch.arrowheadScale, 0.6, 2.0)
          : target.arrowheadScale,
      curveAmount:
        patch.curveAmount !== undefined && Number.isFinite(patch.curveAmount)
          ? clamp(patch.curveAmount, -0.6, 0.6)
          : target.curveAmount,
      cornerRadiusRatio:
        patch.cornerRadiusRatio !== undefined &&
        Number.isFinite(patch.cornerRadiusRatio)
          ? clamp(patch.cornerRadiusRatio, 0, 0.45)
          : target.cornerRadiusRatio,
      lockAspect: nextLockAspect,
      locked: patch.locked !== undefined ? patch.locked : target.locked,
      width: nextW,
      height: nextH,
      x: nextX,
      y: nextY,
      rotation: nextRot,
      label:
        patch.label !== undefined ? patch.label.slice(0, 48) : target.label,
    };

    const prevSnapshot = cloneShapes(shapes);
    const nextShapes = shapes.map((sh) => (sh.id === id ? updated : sh));
    if (shapesEqual(prevSnapshot, nextShapes)) return;

    saveShapesToStorage(nextShapes);
    set({
      shapes: nextShapes,
      past: recordHistory
        ? [...past, prevSnapshot].slice(-MAX_SHAPE_HISTORY)
        : past,
      future: recordHistory ? [] : get().future,
    });
    emitConnectorObjectChanged('shape', id);
  },

  flipShapeDirection: (id) => {
    const { shapes } = get();
    const target = shapes.find((sh) => sh.id === id);
    if (!target || target.locked) return;
    get().updateShapeStyle(id, { rotation: target.rotation + Math.PI });
  },

  toggleShapeLock: (id) => {
    const target = get().shapes.find((sh) => sh.id === id);
    if (!target) return;
    get().updateShapeStyle(id, { locked: !target.locked });
  },

  duplicateShape: (id, bounds, occupiedPositions = []) => {
    const { shapes } = get();
    const orig = shapes.find((sh) => sh.id === id);
    if (!orig) return null;
    if (shapes.length >= MAX_BOARD_SHAPES) {
      set({ statusMessage: `Shape limit reached (${MAX_BOARD_SHAPES} maximum).` });
      return null;
    }

    const prevSnapshot = cloneShapes(shapes);
    const copyId = createUid('shape');
    const pos = findShapeSpawnPosition(
      orig.x + 0.55,
      orig.y - 0.55,
      orig.width,
      orig.height,
      orig.rotation,
      bounds,
      [...occupiedPositions, ...shapes.map((sh) => ({ x: sh.x, y: sh.y }))]
    );

    const copyZ = allocateDuplicateLayerZ('shape', id, shapes);
    const refreshed = get().shapes;
    const copy: BoardShape = {
      ...orig,
      id: copyId,
      x: pos.x,
      y: pos.y,
      locked: false,
      zIndex: copyZ,
      createdAt: Date.now(),
    };

    const nextShapes = [...refreshed, copy];
    saveShapesToStorage(nextShapes);
    clearOtherLayerSelections('shape');
    set({
      shapes: nextShapes,
      past: [...get().past, prevSnapshot].slice(-MAX_SHAPE_HISTORY),
      future: [],
      selectedShapeId: copyId,
    });
    return copy;
  },

  deleteShape: (id) => {
    const { shapes, selectedShapeId, draggingShapeId, transformingShapeId, past } =
      get();
    const target = shapes.find((sh) => sh.id === id);
    if (!target) return false;
    if (target.locked) {
      set({ statusMessage: 'Shape is locked. Unlock it before deleting.' });
      return false;
    }

    const prevSnapshot = cloneShapes(shapes);
    const remaining = shapes.filter((sh) => sh.id !== id);
    saveShapesToStorage(remaining);
    set({
      shapes: remaining,
      past: [...past, prevSnapshot].slice(-MAX_SHAPE_HISTORY),
      future: [],
      selectedShapeId: selectedShapeId === id ? null : selectedShapeId,
      draggingShapeId: draggingShapeId === id ? null : draggingShapeId,
      transformingShapeId: transformingShapeId === id ? null : transformingShapeId,
    });
    emitConnectorObjectDeleted('shape', id);
    return true;
  },

  undo: () => {
    const { past, shapes, future, selectedShapeId } = get();
    if (past.length === 0) return false;
    const prev = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const currentSnapshot = cloneShapes(shapes);
    const nextFuture = [currentSnapshot, ...future].slice(0, MAX_SHAPE_HISTORY);
    saveShapesToStorage(prev);
    const stillSelected =
      selectedShapeId && prev.some((sh) => sh.id === selectedShapeId)
        ? selectedShapeId
        : null;
    set({
      shapes: cloneShapes(prev),
      past: nextPast,
      future: nextFuture,
      selectedShapeId: stillSelected,
      draggingShapeId: null,
      transformingShapeId: null,
      gestureBeforeSnapshot: null,
    });
    emitConnectorSnapshotDiff('shape', currentSnapshot, prev);
    return true;
  },

  redo: () => {
    const { future, shapes, past, selectedShapeId } = get();
    if (future.length === 0) return false;
    const next = future[0];
    const nextFuture = future.slice(1);
    const currentSnapshot = cloneShapes(shapes);
    const nextPast = [...past, currentSnapshot].slice(-MAX_SHAPE_HISTORY);
    saveShapesToStorage(next);
    const stillSelected =
      selectedShapeId && next.some((sh) => sh.id === selectedShapeId)
        ? selectedShapeId
        : null;
    set({
      shapes: cloneShapes(next),
      past: nextPast,
      future: nextFuture,
      selectedShapeId: stillSelected,
      draggingShapeId: null,
      transformingShapeId: null,
      gestureBeforeSnapshot: null,
    });
    emitConnectorSnapshotDiff('shape', currentSnapshot, next);
    return true;
  },

  renormalizeZIndices: (map) => {
    const { shapes } = get();
    let changed = false;
    const nextShapes = shapes.map((sh) => {
      const nextZ = map.get(sh.id);
      if (nextZ !== undefined && nextZ !== sh.zIndex) {
        changed = true;
        return { ...sh, zIndex: nextZ };
      }
      return sh;
    });
    if (changed) {
      if (!saveShapesToStorage(nextShapes)) return false;
      set({ shapes: nextShapes });
    }
    return true;
  },

  applyShapesBatch: (shapes, options) => {
    const currentSnapshot = get().shapes;
    const nextShapes = shapes.map((sh) => ({ ...sh }));
    if (options?.persist !== false) {
      if (!saveShapesToStorage(nextShapes)) return false;
    }
    set({ shapes: nextShapes });
    emitConnectorSnapshotDiff('shape', currentSnapshot, nextShapes);
    return true;
  },

  hydrateFromStorage: () => {
    const loadedShapes = loadShapesFromStorage();
    const loadedCustom = loadCustomShapesFromStorage();
    set({
      shapes: loadedShapes.shapes,
      customShapes: loadedCustom.customShapes,
      past: [],
      future: [],
      metadataParsedOk: loadedShapes.parsedOk,
      customMetadataParsedOk: loadedCustom.parsedOk,
      selectedShapeId: null,
      draggingShapeId: null,
      transformingShapeId: null,
      gestureBeforeSnapshot: null,
    });
  },
}));

registerLayerStoreAdapter({
  kind: 'shape',
  getItems: () => useShapesStore.getState().shapes,
  applyZMap: (map) => useShapesStore.getState().renormalizeZIndices(map),
  getSelectedId: () => useShapesStore.getState().selectedShapeId,
  selectItem: (id) => useShapesStore.getState().selectShape(id),
});
