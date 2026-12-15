import { create } from 'zustand';
import { type BoardBounds, DEFAULT_BOUNDS } from '../types/board';
import {
  type ArrowAnnotation,
  type ArrowBinding,
  type ArrowHeadStyle,
  type AttachmentAnchorKind,
  type BoardAnnotation,
  DRAWINGS_STORAGE_KEY,
  DRAWING_THICKNESS_PRESETS,
  DRAWING_TOOL_CONFIG,
  type DrawingTool,
  type EraserSizePreset,
  type FreehandStroke,
  type FreehandTool,
  MAX_ANNOTATIONS,
  MAX_DRAWING_HISTORY,
  MAX_POINTS_PER_STROKE,
  MAX_TEXTBOX_HEIGHT,
  MAX_TEXTBOX_WIDTH,
  MIN_ARROW_LENGTH,
  MIN_SHAPE_SIZE,
  MIN_TEXTBOX_HEIGHT,
  MIN_TEXTBOX_WIDTH,
  type ShapeAnnotation,
  type ShapeKind,
  type StrokePoint,
  type TextAnnotation,
  type TextBoxAlign,
  type TextBoxBgStyle,
  type TextBoxFontFamily,
  type TextBoxSizePreset,
  clampStrokeSize,
  clampTextBoxText,
  isFreehandStroke,
  normalizeDrawingColor,
  normalizeOptionalColor,
  shapeSupportsFill,
} from '../types/drawing';
import { moveAnnotationsGroupWithinBounds } from '../utils/annotationGeometry';
import { syncBoundArrows } from '../utils/snapEngine';

function isValidFreehandTool(val: unknown): val is FreehandTool {
  return val === 'pen' || val === 'pencil' || val === 'chalk';
}

function isValidShapeKind(val: unknown): val is ShapeKind {
  return (
    val === 'rect' ||
    val === 'circle' ||
    val === 'ellipse' ||
    val === 'line' ||
    val === 'star' ||
    val === 'triangle' ||
    val === 'diamond'
  );
}

function isValidArrowHeadStyle(val: unknown): val is ArrowHeadStyle {
  return val === 'filled' || val === 'open';
}

function isValidAnchorKind(val: unknown): val is AttachmentAnchorKind {
  return (
    val === 'center' ||
    val === 'n' ||
    val === 'ne' ||
    val === 'e' ||
    val === 'se' ||
    val === 's' ||
    val === 'sw' ||
    val === 'w' ||
    val === 'nw'
  );
}

function sanitizeBinding(raw: unknown): ArrowBinding | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.targetId !== 'string' ||
    obj.targetId.length === 0 ||
    typeof obj.localX !== 'number' ||
    typeof obj.localY !== 'number' ||
    !Number.isFinite(obj.localX) ||
    !Number.isFinite(obj.localY)
  ) {
    return null;
  }
  return {
    targetId: obj.targetId,
    localX: Math.max(-0.5, Math.min(0.5, obj.localX)),
    localY: Math.max(-0.5, Math.min(0.5, obj.localY)),
    anchor: isValidAnchorKind(obj.anchor) ? obj.anchor : undefined,
  };
}

function isValidTextFontFamily(val: unknown): val is TextBoxFontFamily {
  return (
    val === 'caveat' ||
    val === 'barlow-condensed' ||
    val === 'ibm-plex-mono' ||
    val === 'oswald'
  );
}

function isValidTextSizePreset(val: unknown): val is TextBoxSizePreset {
  return val === 's' || val === 'm' || val === 'l' || val === 'xl';
}

function isValidTextAlign(val: unknown): val is TextBoxAlign {
  return val === 'left' || val === 'center' || val === 'right';
}

function isValidTextBgStyle(val: unknown): val is TextBoxBgStyle {
  return val === 'transparent' || val === 'paper' || val === 'highlight';
}

function sanitizePoints(raw: unknown): StrokePoint[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: StrokePoint[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_POINTS_PER_STROKE; i++) {
    const pt = raw[i] as Record<string, unknown> | null;
    if (
      !pt ||
      typeof pt !== 'object' ||
      typeof pt.x !== 'number' ||
      typeof pt.y !== 'number' ||
      !Number.isFinite(pt.x) ||
      !Number.isFinite(pt.y)
    ) {
      continue;
    }
    out.push({ x: pt.x, y: pt.y });
  }
  return out.length > 0 ? out : null;
}

function sanitizeAnnotationEntry(
  item: unknown,
  seenIds: Set<string>
): BoardAnnotation | null {
  if (!item || typeof item !== 'object') return null;
  const obj = item as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.length === 0 || seenIds.has(obj.id)) {
    return null;
  }

  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
      ? obj.createdAt
      : Date.now();

  if (obj.kind === undefined || obj.kind === 'freehand') {
    if (!isValidFreehandTool(obj.tool)) return null;
    const points = sanitizePoints(obj.points);
    if (!points) return null;

    seenIds.add(obj.id);
    const cfg = DRAWING_TOOL_CONFIG[obj.tool];
    const opacity =
      typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
        ? Math.max(0.1, Math.min(1, obj.opacity))
        : cfg.defaultOpacity;
    const size =
      typeof obj.size === 'number'
        ? clampStrokeSize(obj.size)
        : DRAWING_THICKNESS_PRESETS[1].size;

    return {
      id: obj.id,
      kind: 'freehand',
      tool: obj.tool,
      color: normalizeDrawingColor(obj.color),
      size,
      opacity,
      points,
      createdAt,
    };
  }

  if (obj.kind === 'shape') {
    if (
      !isValidShapeKind(obj.shape) ||
      typeof obj.x1 !== 'number' ||
      typeof obj.y1 !== 'number' ||
      typeof obj.x2 !== 'number' ||
      typeof obj.y2 !== 'number' ||
      !Number.isFinite(obj.x1) ||
      !Number.isFinite(obj.y1) ||
      !Number.isFinite(obj.x2) ||
      !Number.isFinite(obj.y2)
    ) {
      return null;
    }
    seenIds.add(obj.id);
    const rot =
      obj.shape !== 'line' &&
      typeof obj.rotation === 'number' &&
      Number.isFinite(obj.rotation)
        ? obj.rotation
        : 0;
    return {
      id: obj.id,
      kind: 'shape',
      shape: obj.shape,
      x1: obj.x1,
      y1: obj.y1,
      x2: obj.x2,
      y2: obj.y2,
      strokeColor: normalizeDrawingColor(obj.strokeColor),
      strokeWidth:
        typeof obj.strokeWidth === 'number'
          ? clampStrokeSize(obj.strokeWidth)
          : DRAWING_THICKNESS_PRESETS[1].size,
      fillColor: shapeSupportsFill(obj.shape)
        ? normalizeOptionalColor(obj.fillColor)
        : null,
      opacity:
        typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
          ? Math.max(0.1, Math.min(1, obj.opacity))
          : 0.96,
      ...(rot ? { rotation: rot } : {}),
      createdAt,
    };
  }

  if (obj.kind === 'arrow') {
    if (
      typeof obj.x1 !== 'number' ||
      typeof obj.y1 !== 'number' ||
      typeof obj.x2 !== 'number' ||
      typeof obj.y2 !== 'number' ||
      !Number.isFinite(obj.x1) ||
      !Number.isFinite(obj.y1) ||
      !Number.isFinite(obj.x2) ||
      !Number.isFinite(obj.y2)
    ) {
      return null;
    }
    seenIds.add(obj.id);
    return {
      id: obj.id,
      kind: 'arrow',
      x1: obj.x1,
      y1: obj.y1,
      x2: obj.x2,
      y2: obj.y2,
      color: normalizeDrawingColor(obj.color),
      strokeWidth:
        typeof obj.strokeWidth === 'number'
          ? clampStrokeSize(obj.strokeWidth)
          : DRAWING_THICKNESS_PRESETS[1].size,
      headStyle: isValidArrowHeadStyle(obj.headStyle) ? obj.headStyle : 'filled',
      opacity:
        typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
          ? Math.max(0.1, Math.min(1, obj.opacity))
          : 0.96,
      startBinding: sanitizeBinding(obj.startBinding),
      endBinding: sanitizeBinding(obj.endBinding),
      createdAt,
    };
  }

  if (obj.kind === 'textbox') {
    if (
      typeof obj.x !== 'number' ||
      typeof obj.y !== 'number' ||
      typeof obj.width !== 'number' ||
      typeof obj.height !== 'number' ||
      !Number.isFinite(obj.x) ||
      !Number.isFinite(obj.y) ||
      !Number.isFinite(obj.width) ||
      !Number.isFinite(obj.height)
    ) {
      return null;
    }
    seenIds.add(obj.id);
    const rot =
      typeof obj.rotation === 'number' && Number.isFinite(obj.rotation)
        ? obj.rotation
        : 0;
    return {
      id: obj.id,
      kind: 'textbox',
      x: obj.x,
      y: obj.y,
      width: Math.max(MIN_TEXTBOX_WIDTH, Math.min(MAX_TEXTBOX_WIDTH, obj.width)),
      height: Math.max(MIN_TEXTBOX_HEIGHT, Math.min(MAX_TEXTBOX_HEIGHT, obj.height)),
      text: typeof obj.text === 'string' ? clampTextBoxText(obj.text) : '',
      fontSize: isValidTextSizePreset(obj.fontSize) ? obj.fontSize : 'm',
      fontFamily: isValidTextFontFamily(obj.fontFamily) ? obj.fontFamily : 'caveat',
      color: normalizeDrawingColor(obj.color),
      bold: typeof obj.bold === 'boolean' ? obj.bold : false,
      italic: typeof obj.italic === 'boolean' ? obj.italic : false,
      align: isValidTextAlign(obj.align) ? obj.align : 'left',
      bgStyle: isValidTextBgStyle(obj.bgStyle) ? obj.bgStyle : 'paper',
      opacity:
        typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
          ? Math.max(0.1, Math.min(1, obj.opacity))
          : 1,
      ...(rot ? { rotation: rot } : {}),
      createdAt,
    };
  }

  return null;
}

/**
 * Safely loads and migrates saved Phase 1/2/3 entries without writing back during load.
 * Cleans up any broken arrow attachment IDs in memory safely.
 */
export function loadDrawingsFromStorage(): {
  annotations: BoardAnnotation[];
  parsedOk: boolean;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { annotations: [], parsedOk: false };
    }
    const raw = window.localStorage.getItem(DRAWINGS_STORAGE_KEY);
    if (raw === null) {
      return { annotations: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { annotations: [], parsedOk: false };
    }

    const valid: BoardAnnotation[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed) {
      const sanitized = sanitizeAnnotationEntry(item, seenIds);
      if (sanitized) {
        valid.push(sanitized);
      }
      if (valid.length >= MAX_ANNOTATIONS) break;
    }

    const synced = syncBoundArrows(valid);
    return { annotations: synced.annotations, parsedOk: true };
  } catch {
    return { annotations: [], parsedOk: false };
  }
}

function saveDrawingsToStorage(annotations: ReadonlyArray<BoardAnnotation>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(DRAWINGS_STORAGE_KEY, JSON.stringify(annotations));
    return true;
  } catch {
    return false;
  }
}

function createAnnotationId(prefix = 'ann'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Derived selector for Phase 1 consumers and tests expecting freehand strokes only. */
export function selectFreehandStrokes(state: {
  annotations: ReadonlyArray<BoardAnnotation>;
}): FreehandStroke[] {
  return state.annotations.filter(isFreehandStroke);
}

/** Derived selector returning the primary/last selected annotation ID (or null). */
export function selectPrimaryAnnotationId(state: {
  selectedAnnotationIds: ReadonlyArray<string>;
}): string | null {
  return state.selectedAnnotationIds.length > 0
    ? state.selectedAnnotationIds[state.selectedAnnotationIds.length - 1]
    : null;
}

export interface AnnotationContextMenuState {
  x: number;
  y: number;
}

export interface CommitStrokeInput {
  tool: FreehandTool;
  color: string;
  size: number;
  opacity?: number;
  points: ReadonlyArray<StrokePoint>;
}

export interface CommitShapeInput {
  shape: ShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strokeColor: string;
  strokeWidth: number;
  fillColor?: string | null;
  opacity?: number;
  rotation?: number;
}

export interface CommitArrowInput {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
  headStyle?: ArrowHeadStyle;
  opacity?: number;
  startBinding?: ArrowBinding | null;
  endBinding?: ArrowBinding | null;
}

export interface CommitTextBoxInput {
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  fontSize?: TextBoxSizePreset;
  fontFamily?: TextBoxFontFamily;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  align?: TextBoxAlign;
  bgStyle?: TextBoxBgStyle;
  opacity?: number;
  rotation?: number;
}

export type LayerOrderDirection = 'front' | 'back' | 'forward' | 'backward';

interface DrawingsStoreState {
  /** Single canonical source of truth for all strokes, shapes, arrows, and text boxes */
  annotations: BoardAnnotation[];
  past: BoardAnnotation[][];
  future: BoardAnnotation[][];
  parsedOk: boolean;

  activeTool: DrawingTool | null;
  activeColor: string;
  activeFillColor: string | null;
  activeSize: number;
  eraserSizePreset: EraserSizePreset;
  arrowHeadStyle: ArrowHeadStyle;
  textFontFamily: TextBoxFontFamily;
  textSizePreset: TextBoxSizePreset;
  textBold: boolean;
  textItalic: boolean;
  textAlign: TextBoxAlign;
  textBgStyle: TextBoxBgStyle;
  gridSnapEnabled: boolean;
  toolLocked: boolean;

  isDrawing: boolean;
  /** Canonical multi-selection ID list */
  selectedAnnotationIds: string[];
  editingTextBoxId: string | null;
  annotationContextMenu: AnnotationContextMenuState | null;
  statusMessage: string | null;

  setActiveTool: (tool: DrawingTool | null) => void;
  setActiveColor: (color: string) => void;
  setActiveFillColor: (color: string | null) => void;
  setActiveSize: (size: number) => void;
  setEraserSizePreset: (preset: EraserSizePreset) => void;
  setArrowHeadStyle: (style: ArrowHeadStyle) => void;
  setTextFontFamily: (family: TextBoxFontFamily) => void;
  setTextSizePreset: (size: TextBoxSizePreset) => void;
  setTextBold: (bold: boolean) => void;
  setTextItalic: (italic: boolean) => void;
  setTextAlign: (align: TextBoxAlign) => void;
  setTextBgStyle: (style: TextBoxBgStyle) => void;
  setGridSnapEnabled: (enabled: boolean) => void;
  setToolLocked: (locked: boolean) => void;

  setIsDrawing: (drawing: boolean) => void;
  selectAnnotation: (id: string | null) => void;
  toggleAnnotationSelection: (id: string) => void;
  setSelectedAnnotationIds: (ids: string[]) => void;
  selectAllAnnotations: () => void;
  startEditingTextBox: (id: string | null) => void;
  openAnnotationContextMenu: (x: number, y: number) => void;
  closeAnnotationContextMenu: () => void;
  clearStatusMessage: () => void;

  commitStroke: (input: CommitStrokeInput) => FreehandStroke | null;
  commitShape: (input: CommitShapeInput) => ShapeAnnotation | null;
  commitArrow: (input: CommitArrowInput) => ArrowAnnotation | null;
  commitTextBox: (input: CommitTextBoxInput) => TextAnnotation | null;

  commitAnnotationReplacement: (
    snapshotBefore: BoardAnnotation[],
    nextAnnotations: BoardAnnotation[]
  ) => void;
  setAnnotationsLivePreview: (nextAnnotations: BoardAnnotation[]) => void;

  updateAnnotation: (
    id: string,
    updater: (prev: BoardAnnotation) => BoardAnnotation
  ) => boolean;
  updateSelectedAnnotations: (
    updater: (prev: BoardAnnotation) => BoardAnnotation
  ) => boolean;
  deleteAnnotation: (id: string) => boolean;
  deleteSelectedAnnotations: () => boolean;
  duplicateSelectedAnnotations: (bounds?: BoardBounds) => BoardAnnotation[];
  reorderSelectedAnnotations: (direction: LayerOrderDirection) => boolean;

  undoStroke: () => boolean;
  redoStroke: () => boolean;
  hydrateDrawings: () => void;
}

const initialLoad = loadDrawingsFromStorage();

export const useDrawingsStore = create<DrawingsStoreState>((set, get) => ({
  annotations: initialLoad.annotations,
  past: [],
  future: [],
  parsedOk: initialLoad.parsedOk,

  activeTool: null,
  activeColor: DRAWING_TOOL_CONFIG.chalk.defaultColor,
  activeFillColor: null,
  activeSize: DRAWING_THICKNESS_PRESETS[1].size,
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

  setActiveTool: (tool) =>
    set((s) => ({
      activeTool: tool,
      isDrawing: false,
      annotationContextMenu: null,
      selectedAnnotationIds: tool === 'select' ? s.selectedAnnotationIds : [],
      editingTextBoxId: tool === null ? null : s.editingTextBoxId,
    })),

  setActiveColor: (color) =>
    set({ activeColor: normalizeDrawingColor(color) }),

  setActiveFillColor: (color) =>
    set({ activeFillColor: normalizeOptionalColor(color) }),

  setActiveSize: (size) =>
    set({ activeSize: clampStrokeSize(size) }),

  setEraserSizePreset: (preset) => set({ eraserSizePreset: preset }),
  setArrowHeadStyle: (style) => set({ arrowHeadStyle: style }),
  setTextFontFamily: (family) => set({ textFontFamily: family }),
  setTextSizePreset: (size) => set({ textSizePreset: size }),
  setTextBold: (bold) => set({ textBold: bold }),
  setTextItalic: (italic) => set({ textItalic: italic }),
  setTextAlign: (align) => set({ textAlign: align }),
  setTextBgStyle: (style) => set({ textBgStyle: style }),
  setGridSnapEnabled: (enabled) => set({ gridSnapEnabled: enabled }),
  setToolLocked: (locked) => set({ toolLocked: locked }),

  setIsDrawing: (drawing) => set({ isDrawing: drawing }),

  selectAnnotation: (id) =>
    set({
      selectedAnnotationIds: id ? [id] : [],
      annotationContextMenu: null,
    }),

  toggleAnnotationSelection: (id) =>
    set((s) => {
      const exists = s.selectedAnnotationIds.includes(id);
      return {
        selectedAnnotationIds: exists
          ? s.selectedAnnotationIds.filter((x) => x !== id)
          : [...s.selectedAnnotationIds, id],
        annotationContextMenu: null,
      };
    }),

  setSelectedAnnotationIds: (ids) =>
    set({
      selectedAnnotationIds: Array.from(new Set(ids)),
      annotationContextMenu: null,
    }),

  selectAllAnnotations: () =>
    set((s) => ({
      activeTool: s.activeTool ?? 'select',
      selectedAnnotationIds: s.annotations.map((a) => a.id),
      annotationContextMenu: null,
    })),

  startEditingTextBox: (id) =>
    set((s) => ({
      editingTextBoxId: id,
      annotationContextMenu: null,
      selectedAnnotationIds: id ? [id] : s.selectedAnnotationIds,
    })),

  openAnnotationContextMenu: (x, y) =>
    set({ annotationContextMenu: { x, y } }),

  closeAnnotationContextMenu: () =>
    set({ annotationContextMenu: null }),

  clearStatusMessage: () => set({ statusMessage: null }),

  commitStroke: (input) => {
    const cleanPoints = sanitizePoints(input.points);
    if (!cleanPoints) return null;

    const { annotations, past } = get();
    const cfg = DRAWING_TOOL_CONFIG[input.tool];
    const stroke: FreehandStroke = {
      id: createAnnotationId('stroke'),
      kind: 'freehand',
      tool: input.tool,
      color: normalizeDrawingColor(input.color),
      size: clampStrokeSize(input.size),
      opacity:
        typeof input.opacity === 'number' && Number.isFinite(input.opacity)
          ? Math.max(0.1, Math.min(1, input.opacity))
          : cfg.defaultOpacity,
      points: cleanPoints,
      createdAt: Date.now(),
    };

    const nextAnnotations = [...annotations, stroke].slice(-MAX_ANNOTATIONS);
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      isDrawing: false,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });

    return stroke;
  },

  commitShape: (input) => {
    const dx = Math.abs(input.x2 - input.x1);
    const dy = Math.abs(input.y2 - input.y1);
    const diag = Math.hypot(dx, dy);
    if (input.shape === 'line') {
      if (diag < MIN_SHAPE_SIZE) return null;
    } else if (dx < MIN_SHAPE_SIZE * 0.5 && dy < MIN_SHAPE_SIZE * 0.5) {
      return null;
    }

    const { annotations, past, toolLocked, activeTool } = get();
    const shape: ShapeAnnotation = {
      id: createAnnotationId('shape'),
      kind: 'shape',
      shape: input.shape,
      x1: input.x1,
      y1: input.y1,
      x2: input.x2,
      y2: input.y2,
      strokeColor: normalizeDrawingColor(input.strokeColor),
      strokeWidth: clampStrokeSize(input.strokeWidth),
      fillColor: shapeSupportsFill(input.shape)
        ? normalizeOptionalColor(input.fillColor)
        : null,
      opacity:
        typeof input.opacity === 'number' && Number.isFinite(input.opacity)
          ? Math.max(0.1, Math.min(1, input.opacity))
          : 0.96,
      ...(input.rotation ? { rotation: input.rotation } : {}),
      createdAt: Date.now(),
    };

    const nextAnnotations = [...annotations, shape].slice(-MAX_ANNOTATIONS);
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      isDrawing: false,
      activeTool: !toolLocked && activeTool !== null ? 'select' : activeTool,
      selectedAnnotationIds: [shape.id],
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });

    return shape;
  },

  commitArrow: (input) => {
    const len = Math.hypot(input.x2 - input.x1, input.y2 - input.y1);
    if (len < MIN_ARROW_LENGTH) return null;

    const { annotations, past, toolLocked, activeTool } = get();
    const arrow: ArrowAnnotation = {
      id: createAnnotationId('arrow'),
      kind: 'arrow',
      x1: input.x1,
      y1: input.y1,
      x2: input.x2,
      y2: input.y2,
      color: normalizeDrawingColor(input.color),
      strokeWidth: clampStrokeSize(input.strokeWidth),
      headStyle: input.headStyle ?? 'filled',
      opacity:
        typeof input.opacity === 'number' && Number.isFinite(input.opacity)
          ? Math.max(0.1, Math.min(1, input.opacity))
          : 0.96,
      startBinding: input.startBinding ?? null,
      endBinding: input.endBinding ?? null,
      createdAt: Date.now(),
    };

    const synced = syncBoundArrows([...annotations, arrow].slice(-MAX_ANNOTATIONS));
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(synced.annotations);

    set({
      annotations: synced.annotations,
      past: nextPast,
      future: [],
      isDrawing: false,
      activeTool: !toolLocked && activeTool !== null ? 'select' : activeTool,
      selectedAnnotationIds: [arrow.id],
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });

    return synced.annotations.find((a) => a.id === arrow.id) as ArrowAnnotation ?? arrow;
  },

  commitTextBox: (input) => {
    const {
      annotations,
      past,
      textFontFamily,
      textSizePreset,
      textBold,
      textItalic,
      textAlign,
      textBgStyle,
      activeColor,
    } = get();
    const defaultColor =
      (input.bgStyle ?? textBgStyle) === 'paper' && !input.color
        ? '#231C16'
        : input.color ?? activeColor;

    const textbox: TextAnnotation = {
      id: createAnnotationId('text'),
      kind: 'textbox',
      x: input.x,
      y: input.y,
      width: Math.max(MIN_TEXTBOX_WIDTH, Math.min(MAX_TEXTBOX_WIDTH, input.width)),
      height: Math.max(MIN_TEXTBOX_HEIGHT, Math.min(MAX_TEXTBOX_HEIGHT, input.height)),
      text: clampTextBoxText(input.text ?? ''),
      fontSize: input.fontSize ?? textSizePreset,
      fontFamily: input.fontFamily ?? textFontFamily,
      color: normalizeDrawingColor(defaultColor),
      bold: input.bold ?? textBold,
      italic: input.italic ?? textItalic,
      align: input.align ?? textAlign,
      bgStyle: input.bgStyle ?? textBgStyle,
      opacity:
        typeof input.opacity === 'number' && Number.isFinite(input.opacity)
          ? Math.max(0.1, Math.min(1, input.opacity))
          : 1,
      ...(input.rotation ? { rotation: input.rotation } : {}),
      createdAt: Date.now(),
    };

    const nextAnnotations = [...annotations, textbox].slice(-MAX_ANNOTATIONS);
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      isDrawing: false,
      selectedAnnotationIds: [textbox.id],
      editingTextBoxId: textbox.id,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });

    return textbox;
  },

  setAnnotationsLivePreview: (nextAnnotations) =>
    set({ annotations: syncBoundArrows(nextAnnotations).annotations }),

  commitAnnotationReplacement: (snapshotBefore, nextAnnotations) => {
    const sliced = nextAnnotations.slice(-MAX_ANNOTATIONS);
    const synced = syncBoundArrows(sliced).annotations;
    const { past, selectedAnnotationIds, editingTextBoxId } = get();
    const nextPast = [...past, snapshotBefore].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(synced);
    const idSet = new Set(synced.map((a) => a.id));

    set({
      annotations: synced,
      past: nextPast,
      future: [],
      isDrawing: false,
      annotationContextMenu: null,
      selectedAnnotationIds: selectedAnnotationIds.filter((id) => idSet.has(id)),
      editingTextBoxId:
        editingTextBoxId && idSet.has(editingTextBoxId) ? editingTextBoxId : null,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
  },

  updateAnnotation: (id, updater) => {
    const { annotations, past } = get();
    const idx = annotations.findIndex((a) => a.id === id);
    if (idx === -1) return false;
    const prevItem = annotations[idx];
    const nextItem = updater(prevItem);
    if (nextItem === prevItem) return false;

    const draft = annotations.slice();
    draft[idx] = nextItem;
    const nextAnnotations = syncBoundArrows(draft).annotations;
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
    return true;
  },

  updateSelectedAnnotations: (updater) => {
    const { annotations, selectedAnnotationIds, past } = get();
    if (selectedAnnotationIds.length === 0) return false;
    const selSet = new Set(selectedAnnotationIds);
    let anyChanged = false;
    const draft = annotations.map((item) => {
      if (!selSet.has(item.id)) return item;
      const updated = updater(item);
      if (updated !== item) anyChanged = true;
      return updated;
    });
    if (!anyChanged) return false;

    const nextAnnotations = syncBoundArrows(draft).annotations;
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
    return true;
  },

  deleteAnnotation: (id) => {
    const { annotations, past, selectedAnnotationIds, editingTextBoxId } = get();
    const filtered = annotations.filter((a) => a.id !== id);
    if (filtered.length === annotations.length) return false;

    const nextAnnotations = syncBoundArrows(filtered).annotations;
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      annotationContextMenu: null,
      selectedAnnotationIds: selectedAnnotationIds.filter((x) => x !== id),
      editingTextBoxId: editingTextBoxId === id ? null : editingTextBoxId,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
    return true;
  },

  deleteSelectedAnnotations: () => {
    const { annotations, selectedAnnotationIds, past, editingTextBoxId } = get();
    if (selectedAnnotationIds.length === 0) return false;
    const delSet = new Set(selectedAnnotationIds);
    const filtered = annotations.filter((a) => !delSet.has(a.id));
    if (filtered.length === annotations.length) return false;

    const nextAnnotations = syncBoundArrows(filtered).annotations;
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      annotationContextMenu: null,
      selectedAnnotationIds: [],
      editingTextBoxId:
        editingTextBoxId && delSet.has(editingTextBoxId) ? null : editingTextBoxId,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
    return true;
  },

  duplicateSelectedAnnotations: (bounds = DEFAULT_BOUNDS) => {
    const { annotations, selectedAnnotationIds, past } = get();
    if (selectedAnnotationIds.length === 0) return [];
    const selSet = new Set(selectedAnnotationIds);
    const originals = annotations.filter((a) => selSet.has(a.id));
    if (originals.length === 0) return [];

    const idMap = new Map<string, string>();
    for (const item of originals) {
      idMap.set(item.id, createAnnotationId(item.kind));
    }

    const clonedRaw = originals.map((item) => {
      const newId = idMap.get(item.id)!;
      if (item.kind === 'freehand') {
        return {
          ...item,
          id: newId,
          points: item.points.map((p) => ({ ...p })),
          createdAt: Date.now(),
        };
      }
      if (item.kind === 'arrow') {
        // Preserve binding ONLY if the connected target was duplicated alongside this arrow
        const mappedStart =
          item.startBinding && idMap.has(item.startBinding.targetId)
            ? { ...item.startBinding, targetId: idMap.get(item.startBinding.targetId)! }
            : null;
        const mappedEnd =
          item.endBinding && idMap.has(item.endBinding.targetId)
            ? { ...item.endBinding, targetId: idMap.get(item.endBinding.targetId)! }
            : null;
        return {
          ...item,
          id: newId,
          startBinding: mappedStart,
          endBinding: mappedEnd,
          createdAt: Date.now(),
        };
      }
      return {
        ...item,
        id: newId,
        createdAt: Date.now(),
      };
    });

    const movedGroup = moveAnnotationsGroupWithinBounds(
      clonedRaw,
      0.35,
      -0.35,
      bounds
    ).items;

    const nextAnnotations = syncBoundArrows([
      ...annotations,
      ...movedGroup,
    ]).annotations.slice(-MAX_ANNOTATIONS);
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(nextAnnotations);

    set({
      annotations: nextAnnotations,
      past: nextPast,
      future: [],
      annotationContextMenu: null,
      selectedAnnotationIds: movedGroup.map((a) => a.id),
      editingTextBoxId: null,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });

    return movedGroup;
  },

  reorderSelectedAnnotations: (direction) => {
    const { annotations, selectedAnnotationIds, past } = get();
    if (selectedAnnotationIds.length === 0 || annotations.length <= 1) return false;
    const selSet = new Set(selectedAnnotationIds);
    const next = annotations.slice();

    if (direction === 'front') {
      const rest = next.filter((a) => !selSet.has(a.id));
      const picked = next.filter((a) => selSet.has(a.id));
      next.splice(0, next.length, ...rest, ...picked);
    } else if (direction === 'back') {
      const rest = next.filter((a) => !selSet.has(a.id));
      const picked = next.filter((a) => selSet.has(a.id));
      next.splice(0, next.length, ...picked, ...rest);
    } else if (direction === 'forward') {
      for (let i = next.length - 2; i >= 0; i--) {
        if (selSet.has(next[i].id) && !selSet.has(next[i + 1].id)) {
          const tmp = next[i];
          next[i] = next[i + 1];
          next[i + 1] = tmp;
        }
      }
    } else if (direction === 'backward') {
      for (let i = 1; i < next.length; i++) {
        if (selSet.has(next[i].id) && !selSet.has(next[i - 1].id)) {
          const tmp = next[i];
          next[i] = next[i - 1];
          next[i - 1] = tmp;
        }
      }
    }

    const unchanged = next.every((item, idx) => item === annotations[idx]);
    if (unchanged) return false;

    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(next);

    set({
      annotations: next,
      past: nextPast,
      future: [],
      annotationContextMenu: null,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
    return true;
  },

  undoStroke: () => {
    const { past, annotations, future, selectedAnnotationIds, editingTextBoxId } = get();
    if (past.length === 0) return false;
    const prev = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const nextFuture = [annotations, ...future].slice(0, MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(prev);
    const idSet = new Set(prev.map((a) => a.id));
    set({
      annotations: prev,
      past: nextPast,
      future: nextFuture,
      isDrawing: false,
      annotationContextMenu: null,
      selectedAnnotationIds: selectedAnnotationIds.filter((id) => idSet.has(id)),
      editingTextBoxId:
        editingTextBoxId && idSet.has(editingTextBoxId) ? editingTextBoxId : null,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
    return true;
  },

  redoStroke: () => {
    const { future, annotations, past, selectedAnnotationIds, editingTextBoxId } = get();
    if (future.length === 0) return false;
    const next = future[0];
    const nextFuture = future.slice(1);
    const nextPast = [...past, annotations].slice(-MAX_DRAWING_HISTORY);
    const saved = saveDrawingsToStorage(next);
    const idSet = new Set(next.map((a) => a.id));
    set({
      annotations: next,
      past: nextPast,
      future: nextFuture,
      isDrawing: false,
      annotationContextMenu: null,
      selectedAnnotationIds: selectedAnnotationIds.filter((id) => idSet.has(id)),
      editingTextBoxId:
        editingTextBoxId && idSet.has(editingTextBoxId) ? editingTextBoxId : null,
      statusMessage: saved
        ? null
        : 'Could not save drawing: browser storage is full.',
    });
    return true;
  },

  hydrateDrawings: () => {
    const loaded = loadDrawingsFromStorage();
    set({
      annotations: loaded.annotations,
      past: [],
      future: [],
      parsedOk: loaded.parsedOk,
      isDrawing: false,
      annotationContextMenu: null,
      selectedAnnotationIds: [],
      editingTextBoxId: null,
    });
  },
}));
