import { create } from 'zustand';
import type { BoardBounds, BoardType } from '../types/board';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  type BoardToolPreferences,
  DEFAULT_ERASER_THICKNESS,
  DEFAULT_PEN_SETTINGS,
  DEFAULT_SKETCH_SETTINGS,
  DRAWINGS_STORAGE_KEY,
  DRAWING_COLOR_SWATCHES,
  type DrawingInteractionMode,
  type DrawingPreferences,
  type DrawingStroke,
  DRAW_PREFS_STORAGE_KEY,
  DRAW_RECENT_COLORS_KEY,
  MAX_DRAWING_STROKES,
  MAX_DRAW_HISTORY,
  MAX_ERASER_THICKNESS,
  MAX_POINTS_PER_STROKE,
  MAX_STROKE_THICKNESS,
  MIN_ERASER_THICKNESS,
  MIN_STROKE_THICKNESS,
  type StrokePoint,
  type StrokeToolKind,
  type ToolBrushSettings,
} from '../types/drawing';
import { getAnnotationMaterialConfig, hashStringToSeed } from '../utils/annotationMaterialConfig';
import { eraseStrokesWithCapsule } from '../utils/eraserEngine';
import {
  allocateDuplicateLayerZ,
  allocateTopLayerZ,
  clearOtherLayerSelections,
  registerLayerStoreAdapter,
} from '../utils/layerOrder';
import { normalizeHexColor } from '../utils/noteColors';
import {
  clampPointToBoardBounds,
  simplifyStrokePoints,
  translateStrokePointsClamped,
} from '../utils/strokeGeometry';
import { syncZOrderWatermark } from '../utils/zOrder';

const PRESET_COLOR_SET = new Set(DRAWING_COLOR_SWATCHES.map((c) => c.hex.toUpperCase()));

function makeUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getDefaultBoardToolPrefs(boardType: BoardType): BoardToolPreferences {
  const cfg = getAnnotationMaterialConfig(boardType);
  return {
    penSettings: {
      ...DEFAULT_PEN_SETTINGS,
      color: cfg.defaultToolColors.pen,
    },
    sketchSettings: {
      ...DEFAULT_SKETCH_SETTINGS,
      color: cfg.defaultToolColors.sketch,
    },
  };
}

function cloneStroke(s: DrawingStroke): DrawingStroke {
  return {
    ...s,
    points: s.points.map((p) =>
      p.pressure !== undefined ? { x: p.x, y: p.y, pressure: p.pressure } : { x: p.x, y: p.y }
    ),
  };
}

function cloneStrokes(list: ReadonlyArray<DrawingStroke>): DrawingStroke[] {
  return list.map(cloneStroke);
}

function strokesEqual(
  a: ReadonlyArray<DrawingStroke>,
  b: ReadonlyArray<DrawingStroke>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const sa = a[i];
    const sb = b[i];
    if (
      sa.id !== sb.id ||
      sa.tool !== sb.tool ||
      sa.color !== sb.color ||
      Math.abs(sa.thickness - sb.thickness) > 1e-6 ||
      Math.abs(sa.opacity - sb.opacity) > 1e-6 ||
      Math.abs(sa.smoothing - sb.smoothing) > 1e-6 ||
      sa.pressureSensitive !== sb.pressureSensitive ||
      sa.zIndex !== sb.zIndex ||
      (sa.grainSeed ?? 0) !== (sb.grainSeed ?? 0) ||
      Math.abs((sa.grainOffset ?? 0) - (sb.grainOffset ?? 0)) > 1e-6 ||
      sa.points.length !== sb.points.length
    ) {
      return false;
    }
    for (let j = 0; j < sa.points.length; j++) {
      if (
        Math.abs(sa.points[j].x - sb.points[j].x) > 1e-6 ||
        Math.abs(sa.points[j].y - sb.points[j].y) > 1e-6 ||
        Math.abs((sa.points[j].pressure ?? 0.5) - (sb.points[j].pressure ?? 0.5)) > 1e-4
      ) {
        return false;
      }
    }
  }
  return true;
}

function parseBrushSettings(
  raw: unknown,
  fallback: ToolBrushSettings
): ToolBrushSettings {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const o = raw as Record<string, unknown>;
  return {
    color:
      (typeof o.color === 'string' && normalizeHexColor(o.color)) || fallback.color,
    thickness:
      typeof o.thickness === 'number' && Number.isFinite(o.thickness)
        ? clamp(o.thickness, MIN_STROKE_THICKNESS, MAX_STROKE_THICKNESS)
        : fallback.thickness,
    opacity:
      typeof o.opacity === 'number' && Number.isFinite(o.opacity)
        ? clamp(o.opacity, 0.15, 1)
        : fallback.opacity,
    smoothing:
      typeof o.smoothing === 'number' && Number.isFinite(o.smoothing)
        ? clamp(o.smoothing, 0, 1)
        : fallback.smoothing,
    pressureSensitive:
      typeof o.pressureSensitive === 'boolean'
        ? o.pressureSensitive
        : fallback.pressureSensitive,
  };
}

export function loadDrawPrefsFromStorage(): DrawingPreferences {
  const defaultChalk = getDefaultBoardToolPrefs('chalkboard');
  const defaultWhite = getDefaultBoardToolPrefs('whiteboard');
  const makeFallback = (): DrawingPreferences => ({
    penSettings: { ...DEFAULT_PEN_SETTINGS },
    sketchSettings: { ...DEFAULT_SKETCH_SETTINGS },
    eraserThickness: DEFAULT_ERASER_THICKNESS,
    byBoard: {
      chalkboard: defaultChalk,
      whiteboard: defaultWhite,
    },
  });
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return makeFallback();
    }
    const raw = readCaseStorageItem(DRAW_PREFS_STORAGE_KEY);
    if (!raw) {
      return makeFallback();
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const legacyPen = parseBrushSettings(parsed.penSettings, DEFAULT_PEN_SETTINGS);
    const legacySketch = parseBrushSettings(parsed.sketchSettings, DEFAULT_SKETCH_SETTINGS);
    const rawByBoard =
      parsed.byBoard && typeof parsed.byBoard === 'object'
        ? (parsed.byBoard as Record<string, unknown>)
        : {};
    const rawChalk =
      rawByBoard.chalkboard && typeof rawByBoard.chalkboard === 'object'
        ? (rawByBoard.chalkboard as Record<string, unknown>)
        : null;
    const rawWhite =
      rawByBoard.whiteboard && typeof rawByBoard.whiteboard === 'object'
        ? (rawByBoard.whiteboard as Record<string, unknown>)
        : null;
    return {
      penSettings: legacyPen,
      sketchSettings: legacySketch,
      eraserThickness:
        typeof parsed.eraserThickness === 'number' &&
        Number.isFinite(parsed.eraserThickness)
          ? clamp(parsed.eraserThickness, MIN_ERASER_THICKNESS, MAX_ERASER_THICKNESS)
          : DEFAULT_ERASER_THICKNESS,
      byBoard: {
        chalkboard: rawChalk
          ? {
              penSettings: parseBrushSettings(rawChalk.penSettings, defaultChalk.penSettings),
              sketchSettings: parseBrushSettings(rawChalk.sketchSettings, defaultChalk.sketchSettings),
            }
          : {
              penSettings: { ...legacyPen },
              sketchSettings: { ...legacySketch },
            },
        whiteboard: rawWhite
          ? {
              penSettings: parseBrushSettings(rawWhite.penSettings, defaultWhite.penSettings),
              sketchSettings: parseBrushSettings(rawWhite.sketchSettings, defaultWhite.sketchSettings),
            }
          : defaultWhite,
      },
    };
  } catch {
    return makeFallback();
  }
}

function saveDrawPrefsToStorage(prefs: DrawingPreferences): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    writeCaseStorageItem(DRAW_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota issues for small preferences
  }
}

function loadRecentDrawColors(): string[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = readCaseStorageItem(DRAW_RECENT_COLORS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const norm = normalizeHexColor(item);
      if (!norm || PRESET_COLOR_SET.has(norm) || seen.has(norm)) continue;
      seen.add(norm);
      out.push(norm);
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
}

function saveRecentDrawColors(colors: ReadonlyArray<string>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    writeCaseStorageItem(DRAW_RECENT_COLORS_KEY, JSON.stringify(colors));
  } catch {
    // Ignore quota failure
  }
}

export function loadDrawingsFromStorage(): {
  strokes: DrawingStroke[];
  parsedOk: boolean;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { strokes: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(DRAWINGS_STORAGE_KEY);
    if (raw === null) {
      return { strokes: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { strokes: [], parsedOk: false };
    }

    const valid: DrawingStroke[] = [];
    const seenIds = new Set<string>();

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || !obj.id || seenIds.has(obj.id)) continue;
      if (!Array.isArray(obj.points) || obj.points.length === 0) continue;

      const pts: StrokePoint[] = [];
      for (const pr of obj.points) {
        if (!pr || typeof pr !== 'object') continue;
        const po = pr as Record<string, unknown>;
        if (
          typeof po.x !== 'number' ||
          !Number.isFinite(po.x) ||
          typeof po.y !== 'number' ||
          !Number.isFinite(po.y)
        ) {
          continue;
        }
        const point: StrokePoint = { x: po.x, y: po.y };
        if (typeof po.pressure === 'number' && Number.isFinite(po.pressure)) {
          point.pressure = clamp(po.pressure, 0.15, 1.0);
        }
        pts.push(point);
        if (pts.length >= MAX_POINTS_PER_STROKE) break;
      }
      if (pts.length === 0) continue;

      const tool: StrokeToolKind = obj.tool === 'sketch' ? 'sketch' : 'pen';
      const color =
        (typeof obj.color === 'string' && normalizeHexColor(obj.color)) ||
        (tool === 'sketch' ? DEFAULT_SKETCH_SETTINGS.color : DEFAULT_PEN_SETTINGS.color);

      seenIds.add(obj.id);
      const loadedStroke: DrawingStroke = {
        id: obj.id,
        tool,
        color,
        thickness:
          typeof obj.thickness === 'number' && Number.isFinite(obj.thickness)
            ? clamp(obj.thickness, MIN_STROKE_THICKNESS, MAX_STROKE_THICKNESS)
            : tool === 'sketch'
              ? DEFAULT_SKETCH_SETTINGS.thickness
              : DEFAULT_PEN_SETTINGS.thickness,
        opacity:
          typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
            ? clamp(obj.opacity, 0.15, 1.0)
            : tool === 'sketch'
              ? DEFAULT_SKETCH_SETTINGS.opacity
              : DEFAULT_PEN_SETTINGS.opacity,
        points: pts,
        smoothing:
          typeof obj.smoothing === 'number' && Number.isFinite(obj.smoothing)
            ? clamp(obj.smoothing, 0, 1)
            : tool === 'sketch'
              ? DEFAULT_SKETCH_SETTINGS.smoothing
              : DEFAULT_PEN_SETTINGS.smoothing,
        pressureSensitive:
          typeof obj.pressureSensitive === 'boolean' ? obj.pressureSensitive : true,
        zIndex:
          typeof obj.zIndex === 'number' && Number.isFinite(obj.zIndex)
            ? Math.max(1, Math.round(obj.zIndex))
            : valid.length + 1,
        createdAt:
          typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
            ? obj.createdAt
            : Date.now(),
      };
      if (typeof obj.grainSeed === 'number' && Number.isFinite(obj.grainSeed)) {
        loadedStroke.grainSeed = obj.grainSeed;
      }
      if (
        typeof obj.grainOffset === 'number' &&
        Number.isFinite(obj.grainOffset) &&
        obj.grainOffset >= 0
      ) {
        loadedStroke.grainOffset = obj.grainOffset;
      }
      valid.push(loadedStroke);
      if (valid.length >= MAX_DRAWING_STROKES) break;
    }

    syncZOrderWatermark(valid);
    return { strokes: valid, parsedOk: true };
  } catch {
    return { strokes: [], parsedOk: false };
  }
}

function saveDrawingsToStorage(strokes: ReadonlyArray<DrawingStroke>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(DRAWINGS_STORAGE_KEY, JSON.stringify(strokes));
  } catch {
    return false;
  }
}

export interface CommitStrokeParams {
  tool: StrokeToolKind;
  points: ReadonlyArray<StrokePoint>;
  bounds: BoardBounds;
  color?: string;
  thickness?: number;
  opacity?: number;
  smoothing?: number;
  pressureSensitive?: boolean;
  grainSeed?: number;
  grainOffset?: number;
  /** When true, keeps exact live preview points without post-release RDP simplification */
  preservePoints?: boolean;
}

export type DrawingStrokeUpdatePatch = Partial<
  Pick<DrawingStroke, 'color' | 'thickness' | 'opacity' | 'smoothing' | 'pressureSensitive'>
>;

interface DrawingsStoreState {
  strokes: DrawingStroke[];
  past: DrawingStroke[][];
  future: DrawingStroke[][];
  metadataParsedOk: boolean;

  isDrawOpen: boolean;
  interactionMode: DrawingInteractionMode;
  lastBrushTool: StrokeToolKind;
  selectedStrokeId: string | null;
  draggingStrokeId: string | null;
  isDrawingActive: boolean;
  gestureBeforeSnapshot: DrawingStroke[] | null;
  statusMessage: string | null;

  penSettings: ToolBrushSettings;
  sketchSettings: ToolBrushSettings;
  byBoardPrefs: Record<BoardType, BoardToolPreferences>;
  eraserThickness: number;
  recentColors: string[];

  openDrawPanel: (mode?: DrawingInteractionMode) => void;
  closeDrawPanel: () => void;
  toggleDrawPanel: () => void;
  setInteractionMode: (mode: DrawingInteractionMode) => void;
  setDrawingActive: (active: boolean) => void;
  clearStatusMessage: () => void;

  getBrushSettingsForBoard: (
    boardType: BoardType,
    tool: StrokeToolKind
  ) => ToolBrushSettings;
  updateToolSettings: (
    tool: StrokeToolKind,
    patch: Partial<ToolBrushSettings>,
    boardType?: BoardType
  ) => void;
  setEraserThickness: (thickness: number) => void;
  recordRecentColor: (color: string) => void;

  selectStroke: (id: string | null) => void;
  clearStrokeSelection: () => void;
  commitStroke: (params: CommitStrokeParams) => DrawingStroke | null;
  updateSelectedStroke: (id: string, patch: DrawingStrokeUpdatePatch) => boolean;
  startStrokeDrag: (id: string) => void;
  moveStrokeBy: (id: string, dx: number, dy: number, bounds: BoardBounds) => void;
  endStrokeDrag: () => void;
  duplicateStroke: (id: string, bounds: BoardBounds) => DrawingStroke | null;
  deleteStroke: (id: string) => boolean;

  beginEraseGesture: () => void;
  applyEraseSegment: (segA: StrokePoint, segB: StrokePoint) => boolean;
  endEraseGesture: () => boolean;
  eraseSegmentOnce: (segA: StrokePoint, segB: StrokePoint) => boolean;

  undo: () => boolean;
  redo: () => boolean;
  renormalizeZIndices: (idMap: Map<string, number>) => boolean;
  applyStrokesBatch: (
    strokes: ReadonlyArray<DrawingStroke>,
    options?: { persist?: boolean }
  ) => boolean;
  hydrateFromStorage: () => void;
}

const initialDrawings = loadDrawingsFromStorage();
const initialPrefs = loadDrawPrefsFromStorage();
const initialRecentColors = loadRecentDrawColors();

export const useDrawingsStore = create<DrawingsStoreState>((set, get) => ({
  strokes: initialDrawings.strokes,
  past: [],
  future: [],
  metadataParsedOk: initialDrawings.parsedOk,

  isDrawOpen: false,
  interactionMode: 'pen',
  lastBrushTool: 'pen',
  selectedStrokeId: null,
  draggingStrokeId: null,
  isDrawingActive: false,
  gestureBeforeSnapshot: null,
  statusMessage: null,

  penSettings: initialPrefs.penSettings,
  sketchSettings: initialPrefs.sketchSettings,
  byBoardPrefs: {
    chalkboard: initialPrefs.byBoard?.chalkboard ?? getDefaultBoardToolPrefs('chalkboard'),
    whiteboard: initialPrefs.byBoard?.whiteboard ?? getDefaultBoardToolPrefs('whiteboard'),
  },
  eraserThickness: initialPrefs.eraserThickness,
  recentColors: initialRecentColors,

  openDrawPanel: (mode) => {
    const s = get();
    const nextMode = mode ?? (s.interactionMode === 'select' ? s.lastBrushTool : s.interactionMode);
    set({
      isDrawOpen: true,
      interactionMode: nextMode,
      lastBrushTool:
        nextMode === 'pen' || nextMode === 'sketch' ? nextMode : s.lastBrushTool,
    });
  },

  closeDrawPanel: () => {
    set({
      isDrawOpen: false,
      interactionMode: 'select',
      isDrawingActive: false,
      draggingStrokeId: null,
      gestureBeforeSnapshot: null,
    });
  },

  toggleDrawPanel: () => {
    const s = get();
    if (s.isDrawOpen) {
      s.closeDrawPanel();
    } else {
      s.openDrawPanel();
    }
  },

  setInteractionMode: (mode) => {
    set((s) => ({
      interactionMode: mode,
      lastBrushTool: mode === 'pen' || mode === 'sketch' ? mode : s.lastBrushTool,
      selectedStrokeId: mode === 'select' ? s.selectedStrokeId : null,
      isDrawingActive: false,
    }));
  },

  setDrawingActive: (active) => {
    set({ isDrawingActive: active });
  },

  clearStatusMessage: () => {
    set({ statusMessage: null });
  },

  getBrushSettingsForBoard: (boardType, tool) => {
    const s = get();
    const bp = s.byBoardPrefs?.[boardType] ?? getDefaultBoardToolPrefs(boardType);
    return tool === 'sketch' ? bp.sketchSettings : bp.penSettings;
  },

  updateToolSettings: (tool, patch, boardType) => {
    const s = get();
    const activeBoard: BoardType = boardType ?? 'chalkboard';
    const currentBoardPrefs =
      s.byBoardPrefs?.[activeBoard] ?? getDefaultBoardToolPrefs(activeBoard);
    const current = boardType
      ? tool === 'pen'
        ? currentBoardPrefs.penSettings
        : currentBoardPrefs.sketchSettings
      : tool === 'pen'
        ? s.penSettings
        : s.sketchSettings;
    const next: ToolBrushSettings = {
      color:
        (patch.color !== undefined && normalizeHexColor(patch.color)) ||
        current.color,
      thickness:
        patch.thickness !== undefined && Number.isFinite(patch.thickness)
          ? clamp(patch.thickness, MIN_STROKE_THICKNESS, MAX_STROKE_THICKNESS)
          : current.thickness,
      opacity:
        patch.opacity !== undefined && Number.isFinite(patch.opacity)
          ? clamp(patch.opacity, 0.15, 1.0)
          : current.opacity,
      smoothing:
        patch.smoothing !== undefined && Number.isFinite(patch.smoothing)
          ? clamp(patch.smoothing, 0, 1)
          : current.smoothing,
      pressureSensitive:
        typeof patch.pressureSensitive === 'boolean'
          ? patch.pressureSensitive
          : current.pressureSensitive,
    };

    const nextBoardPrefs: BoardToolPreferences = {
      penSettings: tool === 'pen' ? next : currentBoardPrefs.penSettings,
      sketchSettings: tool === 'sketch' ? next : currentBoardPrefs.sketchSettings,
    };
    const nextByBoard: Record<BoardType, BoardToolPreferences> = {
      chalkboard:
        activeBoard === 'chalkboard'
          ? nextBoardPrefs
          : s.byBoardPrefs?.chalkboard ?? getDefaultBoardToolPrefs('chalkboard'),
      whiteboard:
        activeBoard === 'whiteboard'
          ? nextBoardPrefs
          : s.byBoardPrefs?.whiteboard ?? getDefaultBoardToolPrefs('whiteboard'),
    };
    const nextPen =
      !boardType || boardType === 'chalkboard'
        ? tool === 'pen'
          ? next
          : s.penSettings
        : s.penSettings;
    const nextSketch =
      !boardType || boardType === 'chalkboard'
        ? tool === 'sketch'
          ? next
          : s.sketchSettings
        : s.sketchSettings;

    const nextPrefs: DrawingPreferences = {
      penSettings: nextPen,
      sketchSettings: nextSketch,
      eraserThickness: s.eraserThickness,
      byBoard: nextByBoard,
    };
    saveDrawPrefsToStorage(nextPrefs);
    if (patch.color !== undefined) {
      get().recordRecentColor(next.color);
    }
    set({
      penSettings: nextPen,
      sketchSettings: nextSketch,
      byBoardPrefs: nextByBoard,
    });
  },

  setEraserThickness: (thickness) => {
    if (!Number.isFinite(thickness)) return;
    const clamped = clamp(thickness, MIN_ERASER_THICKNESS, MAX_ERASER_THICKNESS);
    const s = get();
    saveDrawPrefsToStorage({
      penSettings: s.penSettings,
      sketchSettings: s.sketchSettings,
      eraserThickness: clamped,
      byBoard: s.byBoardPrefs,
    });
    set({ eraserThickness: clamped });
  },

  recordRecentColor: (color) => {
    const norm = normalizeHexColor(color);
    if (!norm || PRESET_COLOR_SET.has(norm)) return;
    const prev = get().recentColors;
    const next = [norm, ...prev.filter((c) => c !== norm)].slice(0, 8);
    saveRecentDrawColors(next);
    set({ recentColors: next });
  },

  selectStroke: (id) => {
    if (!id) {
      set({ selectedStrokeId: null });
      return;
    }
    const target = get().strokes.find((st) => st.id === id);
    if (!target) return;
    clearOtherLayerSelections('annotation');
    set({ selectedStrokeId: id });
  },

  clearStrokeSelection: () => {
    set({ selectedStrokeId: null });
  },

  commitStroke: (params) => {
    const s = get();
    if (s.strokes.length >= MAX_DRAWING_STROKES) {
      set({
        statusMessage: `Drawing stroke limit reached (${MAX_DRAWING_STROKES} max).`,
      });
      return null;
    }
    if (params.points.length === 0) return null;

    const defaults = params.tool === 'sketch' ? s.sketchSettings : s.penSettings;
    const thickness = clamp(
      params.thickness ?? defaults.thickness,
      MIN_STROKE_THICKNESS,
      MAX_STROKE_THICKNESS
    );
    const color =
      (params.color !== undefined && normalizeHexColor(params.color)) ||
      defaults.color;
    const opacity = clamp(params.opacity ?? defaults.opacity, 0.15, 1.0);
    const smoothing = clamp(params.smoothing ?? defaults.smoothing, 0, 1);
    const pressureSensitive =
      params.pressureSensitive ?? defaults.pressureSensitive;

    const clampedPts = params.points.slice(0, MAX_POINTS_PER_STROKE).map((p) => {
      const c = clampPointToBoardBounds(p.x, p.y, params.bounds, thickness);
      return p.pressure !== undefined
        ? { x: c.x, y: c.y, pressure: clamp(p.pressure, 0.15, 1.0) }
        : c;
    });

    const finalPts =
      !params.preservePoints && clampedPts.length > 24
        ? simplifyStrokePoints(clampedPts, params.tool === 'sketch' ? 0.008 : 0.005)
        : clampedPts;

    const strokeId = makeUid('stroke');
    const zIndex = allocateTopLayerZ(s.strokes);
    const created: DrawingStroke = {
      id: strokeId,
      tool: params.tool,
      color,
      thickness,
      opacity,
      points: finalPts,
      smoothing,
      pressureSensitive,
      zIndex,
      createdAt: Date.now(),
      grainSeed:
        typeof params.grainSeed === 'number' && Number.isFinite(params.grainSeed)
          ? params.grainSeed
          : hashStringToSeed(strokeId),
      grainOffset:
        typeof params.grainOffset === 'number' && Number.isFinite(params.grainOffset)
          ? Math.max(0, params.grainOffset)
          : 0,
    };

    const prevSnapshot = cloneStrokes(s.strokes);
    const nextStrokes = [...s.strokes, created];
    if (!saveDrawingsToStorage(nextStrokes)) {
      set({ statusMessage: 'Could not save drawing: browser storage is full.' });
      return null;
    }

    set({
      strokes: nextStrokes,
      past: [...s.past, prevSnapshot].slice(-MAX_DRAW_HISTORY),
      future: [],
      statusMessage: null,
    });
    return created;
  },

  updateSelectedStroke: (id, patch) => {
    const { strokes, past } = get();
    const target = strokes.find((st) => st.id === id);
    if (!target) return false;

    const prevSnapshot = cloneStrokes(strokes);
    const updated: DrawingStroke = {
      ...target,
      color:
        (patch.color !== undefined && normalizeHexColor(patch.color)) ||
        target.color,
      thickness:
        patch.thickness !== undefined && Number.isFinite(patch.thickness)
          ? clamp(patch.thickness, MIN_STROKE_THICKNESS, MAX_STROKE_THICKNESS)
          : target.thickness,
      opacity:
        patch.opacity !== undefined && Number.isFinite(patch.opacity)
          ? clamp(patch.opacity, 0.15, 1.0)
          : target.opacity,
      smoothing:
        patch.smoothing !== undefined && Number.isFinite(patch.smoothing)
          ? clamp(patch.smoothing, 0, 1)
          : target.smoothing,
      pressureSensitive:
        typeof patch.pressureSensitive === 'boolean'
          ? patch.pressureSensitive
          : target.pressureSensitive,
    };

    const nextStrokes = strokes.map((st) => (st.id === id ? updated : st));
    if (strokesEqual(prevSnapshot, nextStrokes)) return false;
    saveDrawingsToStorage(nextStrokes);
    if (patch.color !== undefined) {
      get().recordRecentColor(updated.color);
    }
    set({
      strokes: nextStrokes,
      past: [...past, prevSnapshot].slice(-MAX_DRAW_HISTORY),
      future: [],
    });
    return true;
  },

  startStrokeDrag: (id) => {
    const { strokes } = get();
    if (!strokes.some((st) => st.id === id)) return;
    clearOtherLayerSelections('annotation');
    set({
      selectedStrokeId: id,
      draggingStrokeId: id,
      gestureBeforeSnapshot: cloneStrokes(strokes),
    });
  },

  moveStrokeBy: (id, dx, dy, bounds) => {
    const { gestureBeforeSnapshot } = get();
    const source = gestureBeforeSnapshot?.find((st) => st.id === id);
    if (!source) return;
    const movedPts = translateStrokePointsClamped(
      source.points,
      dx,
      dy,
      bounds,
      source.thickness
    );
    set((s) => ({
      strokes: s.strokes.map((st) =>
        st.id === id ? { ...st, points: movedPts } : st
      ),
    }));
  },

  endStrokeDrag: () => {
    const { draggingStrokeId, strokes, gestureBeforeSnapshot, past } = get();
    if (!draggingStrokeId) return;
    const changed = gestureBeforeSnapshot
      ? !strokesEqual(gestureBeforeSnapshot, strokes)
      : false;
    if (changed && gestureBeforeSnapshot) {
      saveDrawingsToStorage(strokes);
      set({
        past: [...past, gestureBeforeSnapshot].slice(-MAX_DRAW_HISTORY),
        future: [],
        draggingStrokeId: null,
        gestureBeforeSnapshot: null,
      });
    } else {
      set({
        strokes: gestureBeforeSnapshot ?? strokes,
        draggingStrokeId: null,
        gestureBeforeSnapshot: null,
      });
    }
  },

  duplicateStroke: (id, bounds) => {
    const { strokes, past } = get();
    const orig = strokes.find((st) => st.id === id);
    if (!orig) return null;
    if (strokes.length >= MAX_DRAWING_STROKES) {
      set({ statusMessage: `Drawing limit reached (${MAX_DRAWING_STROKES} max).` });
      return null;
    }

    const dupPts = translateStrokePointsClamped(
      orig.points,
      0.5,
      -0.4,
      bounds,
      orig.thickness
    );
    const dup: DrawingStroke = {
      ...cloneStroke(orig),
      id: makeUid('stroke'),
      points: dupPts,
      zIndex: allocateDuplicateLayerZ('annotation', id, strokes),
      createdAt: Date.now(),
    };

    const prevSnapshot = cloneStrokes(strokes);
    const nextStrokes = [...strokes, dup];
    saveDrawingsToStorage(nextStrokes);
    clearOtherLayerSelections('annotation');
    set({
      strokes: nextStrokes,
      past: [...past, prevSnapshot].slice(-MAX_DRAW_HISTORY),
      future: [],
      selectedStrokeId: dup.id,
      statusMessage: null,
    });
    return dup;
  },

  deleteStroke: (id) => {
    const { strokes, past, selectedStrokeId, draggingStrokeId } = get();
    if (!strokes.some((st) => st.id === id)) return false;
    const prevSnapshot = cloneStrokes(strokes);
    const remaining = strokes.filter((st) => st.id !== id);
    saveDrawingsToStorage(remaining);
    set({
      strokes: remaining,
      past: [...past, prevSnapshot].slice(-MAX_DRAW_HISTORY),
      future: [],
      selectedStrokeId: selectedStrokeId === id ? null : selectedStrokeId,
      draggingStrokeId: draggingStrokeId === id ? null : draggingStrokeId,
    });
    return true;
  },

  beginEraseGesture: () => {
    const { strokes } = get();
    set({
      gestureBeforeSnapshot: cloneStrokes(strokes),
      isDrawingActive: true,
    });
  },

  applyEraseSegment: (segA, segB) => {
    const { strokes, eraserThickness, selectedStrokeId } = get();
    if (strokes.length === 0) return false;
    const { strokes: nextStrokes, changed } = eraseStrokesWithCapsule(
      strokes,
      segA,
      segB,
      eraserThickness
    );
    if (!changed) return false;
    const selStillExists =
      selectedStrokeId && nextStrokes.some((st) => st.id === selectedStrokeId)
        ? selectedStrokeId
        : null;
    set({
      strokes: nextStrokes,
      selectedStrokeId: selStillExists,
    });
    return true;
  },

  endEraseGesture: () => {
    const { gestureBeforeSnapshot, strokes, past } = get();
    set({ isDrawingActive: false, gestureBeforeSnapshot: null });
    if (!gestureBeforeSnapshot) return false;
    const changed = !strokesEqual(gestureBeforeSnapshot, strokes);
    if (!changed) return false;
    saveDrawingsToStorage(strokes);
    set({
      past: [...past, gestureBeforeSnapshot].slice(-MAX_DRAW_HISTORY),
      future: [],
    });
    return true;
  },

  eraseSegmentOnce: (segA, segB) => {
    const s = get();
    s.beginEraseGesture();
    s.applyEraseSegment(segA, segB);
    return s.endEraseGesture();
  },

  undo: () => {
    const { past, strokes, future, selectedStrokeId } = get();
    if (past.length === 0) return false;
    const prev = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const currentSnapshot = cloneStrokes(strokes);
    const nextFuture = [currentSnapshot, ...future].slice(0, MAX_DRAW_HISTORY);
    saveDrawingsToStorage(prev);
    const stillSel =
      selectedStrokeId && prev.some((st) => st.id === selectedStrokeId)
        ? selectedStrokeId
        : null;
    set({
      strokes: cloneStrokes(prev),
      past: nextPast,
      future: nextFuture,
      selectedStrokeId: stillSel,
      draggingStrokeId: null,
      gestureBeforeSnapshot: null,
      isDrawingActive: false,
    });
    return true;
  },

  redo: () => {
    const { future, strokes, past, selectedStrokeId } = get();
    if (future.length === 0) return false;
    const next = future[0];
    const nextFuture = future.slice(1);
    const currentSnapshot = cloneStrokes(strokes);
    const nextPast = [...past, currentSnapshot].slice(-MAX_DRAW_HISTORY);
    saveDrawingsToStorage(next);
    const stillSel =
      selectedStrokeId && next.some((st) => st.id === selectedStrokeId)
        ? selectedStrokeId
        : null;
    set({
      strokes: cloneStrokes(next),
      past: nextPast,
      future: nextFuture,
      selectedStrokeId: stillSel,
      draggingStrokeId: null,
      gestureBeforeSnapshot: null,
      isDrawingActive: false,
    });
    return true;
  },

  renormalizeZIndices: (idMap) => {
    let changed = false;
    const nextStrokes = get().strokes.map((st) => {
      const z = idMap.get(st.id);
      if (z !== undefined && z !== st.zIndex) {
        changed = true;
        return { ...st, zIndex: z };
      }
      return st;
    });
    if (!changed) return true;
    const ok = saveDrawingsToStorage(nextStrokes);
    if (!ok) return false;
    set({ strokes: nextStrokes });
    return true;
  },

  applyStrokesBatch: (strokes, options) => {
    const nextStrokes = strokes.map((st) => ({
      ...st,
      points: st.points.map((pt) => ({ ...pt })),
    }));
    if (options?.persist !== false) {
      if (!saveDrawingsToStorage(nextStrokes)) return false;
    }
    set({ strokes: nextStrokes });
    return true;
  },

  hydrateFromStorage: () => {
    const loaded = loadDrawingsFromStorage();
    const prefs = loadDrawPrefsFromStorage();
    const recents = loadRecentDrawColors();
    set({
      strokes: loaded.strokes,
      metadataParsedOk: loaded.parsedOk,
      penSettings: prefs.penSettings,
      sketchSettings: prefs.sketchSettings,
      byBoardPrefs: {
        chalkboard: prefs.byBoard?.chalkboard ?? getDefaultBoardToolPrefs('chalkboard'),
        whiteboard: prefs.byBoard?.whiteboard ?? getDefaultBoardToolPrefs('whiteboard'),
      },
      eraserThickness: prefs.eraserThickness,
      recentColors: recents,
      past: [],
      future: [],
      isDrawOpen: false,
      selectedStrokeId: null,
      draggingStrokeId: null,
      gestureBeforeSnapshot: null,
      isDrawingActive: false,
    });
  },
}));

registerLayerStoreAdapter({
  kind: 'annotation',
  getItems: () => useDrawingsStore.getState().strokes,
  applyZMap: (map) => useDrawingsStore.getState().renormalizeZIndices(map),
  getSelectedId: () => useDrawingsStore.getState().selectedStrokeId,
  selectItem: (id) => useDrawingsStore.getState().selectStroke(id),
});
