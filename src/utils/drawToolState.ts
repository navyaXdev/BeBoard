import {
  type ArrowEndpointCap,
  type ArrowLineStyle,
  type ArrowRouteStyle,
  type BoardAnnotation,
  DRAWING_THICKNESS_PRESETS,
  DRAWING_TOOL_CONFIG,
  DRAW_UI_STORAGE_KEY,
  type DrawingTool,
  type EraserSizePreset,
  type FreehandTool,
  type TextBoxAlign,
  type TextBoxBgStyle,
  type TextBoxFontFamily,
  type TextBoxSizePreset,
  clampStrokeSize,
  isFreehandTool,
  normalizeDrawingColor,
  normalizeOptionalColor,
  resolveArrowCaps,
  shapeSupportsFill,
} from '../types/drawing';

export interface DrawUiPersistedDefaults {
  panelOpen: boolean;
  activeBrush: FreehandTool;
  activeColor: string;
  activeFillColor: string | null;
  activeSize: number;
  activeOpacity: number;
  eraserSizePreset: EraserSizePreset;
  arrowStartHead: ArrowEndpointCap;
  arrowEndHead: ArrowEndpointCap;
  arrowRouteStyle: ArrowRouteStyle;
  arrowLineStyle: ArrowLineStyle;
  textFontFamily: TextBoxFontFamily;
  textSizePreset: TextBoxSizePreset;
  textBold: boolean;
  textItalic: boolean;
  textAlign: TextBoxAlign;
  textBgStyle: TextBoxBgStyle;
  gridSnapEnabled: boolean;
  toolLocked: boolean;
}

export const DEFAULT_DRAW_UI_PERSISTED: DrawUiPersistedDefaults = {
  panelOpen: true,
  activeBrush: 'chalk',
  activeColor: DRAWING_TOOL_CONFIG.chalk.defaultColor,
  activeFillColor: null,
  activeSize: DRAWING_THICKNESS_PRESETS[1].size,
  activeOpacity: 0.96,
  eraserSizePreset: 'medium',
  arrowStartHead: 'none',
  arrowEndHead: 'filled',
  arrowRouteStyle: 'straight',
  arrowLineStyle: 'solid',
  textFontFamily: 'caveat',
  textSizePreset: 'm',
  textBold: false,
  textItalic: false,
  textAlign: 'left',
  textBgStyle: 'paper',
  gridSnapEnabled: false,
  toolLocked: false,
};

function isValidBrush(val: unknown): val is FreehandTool {
  return val === 'pen' || val === 'pencil' || val === 'chalk';
}

function isValidEraserPreset(val: unknown): val is EraserSizePreset {
  return val === 'small' || val === 'medium' || val === 'large';
}

function isValidArrowCap(val: unknown): val is ArrowEndpointCap {
  return val === 'none' || val === 'filled' || val === 'open';
}

function isValidArrowRoute(val: unknown): val is ArrowRouteStyle {
  return val === 'straight' || val === 'curved' || val === 'elbow';
}

function isValidArrowLine(val: unknown): val is ArrowLineStyle {
  return val === 'solid' || val === 'dashed' || val === 'dotted';
}

function isValidFontFamily(val: unknown): val is TextBoxFontFamily {
  return (
    val === 'caveat' ||
    val === 'barlow-condensed' ||
    val === 'ibm-plex-mono' ||
    val === 'oswald'
  );
}

function isValidSizePreset(val: unknown): val is TextBoxSizePreset {
  return val === 's' || val === 'm' || val === 'l' || val === 'xl';
}

function isValidAlign(val: unknown): val is TextBoxAlign {
  return val === 'left' || val === 'center' || val === 'right';
}

function isValidBgStyle(val: unknown): val is TextBoxBgStyle {
  return val === 'transparent' || val === 'paper' || val === 'highlight';
}

/**
 * Loads Draw UI panel state, brush choice, and tool defaults from `beboard.drawui.v1`.
 * NEVER reads or restores `dockOpen` — after reload the Dock always starts closed.
 */
export function loadDrawUiFromStorage(): DrawUiPersistedDefaults {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_DRAW_UI_PERSISTED };
    }
    const raw = window.localStorage.getItem(DRAW_UI_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DRAW_UI_PERSISTED };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_DRAW_UI_PERSISTED };
    }
    const obj = parsed as Record<string, unknown>;
    return {
      panelOpen:
        typeof obj.panelOpen === 'boolean'
          ? obj.panelOpen
          : DEFAULT_DRAW_UI_PERSISTED.panelOpen,
      activeBrush: isValidBrush(obj.activeBrush)
        ? obj.activeBrush
        : DEFAULT_DRAW_UI_PERSISTED.activeBrush,
      activeColor:
        typeof obj.activeColor === 'string'
          ? normalizeDrawingColor(obj.activeColor)
          : DEFAULT_DRAW_UI_PERSISTED.activeColor,
      activeFillColor:
        obj.activeFillColor === null
          ? null
          : typeof obj.activeFillColor === 'string'
            ? normalizeOptionalColor(obj.activeFillColor)
            : DEFAULT_DRAW_UI_PERSISTED.activeFillColor,
      activeSize:
        typeof obj.activeSize === 'number'
          ? clampStrokeSize(obj.activeSize)
          : DEFAULT_DRAW_UI_PERSISTED.activeSize,
      activeOpacity:
        typeof obj.activeOpacity === 'number' && Number.isFinite(obj.activeOpacity)
          ? Math.max(0.1, Math.min(1, obj.activeOpacity))
          : DEFAULT_DRAW_UI_PERSISTED.activeOpacity,
      eraserSizePreset: isValidEraserPreset(obj.eraserSizePreset)
        ? obj.eraserSizePreset
        : DEFAULT_DRAW_UI_PERSISTED.eraserSizePreset,
      arrowStartHead: isValidArrowCap(obj.arrowStartHead)
        ? obj.arrowStartHead
        : DEFAULT_DRAW_UI_PERSISTED.arrowStartHead,
      arrowEndHead: isValidArrowCap(obj.arrowEndHead)
        ? obj.arrowEndHead
        : DEFAULT_DRAW_UI_PERSISTED.arrowEndHead,
      arrowRouteStyle: isValidArrowRoute(obj.arrowRouteStyle)
        ? obj.arrowRouteStyle
        : DEFAULT_DRAW_UI_PERSISTED.arrowRouteStyle,
      arrowLineStyle: isValidArrowLine(obj.arrowLineStyle)
        ? obj.arrowLineStyle
        : DEFAULT_DRAW_UI_PERSISTED.arrowLineStyle,
      textFontFamily: isValidFontFamily(obj.textFontFamily)
        ? obj.textFontFamily
        : DEFAULT_DRAW_UI_PERSISTED.textFontFamily,
      textSizePreset: isValidSizePreset(obj.textSizePreset)
        ? obj.textSizePreset
        : DEFAULT_DRAW_UI_PERSISTED.textSizePreset,
      textBold:
        typeof obj.textBold === 'boolean'
          ? obj.textBold
          : DEFAULT_DRAW_UI_PERSISTED.textBold,
      textItalic:
        typeof obj.textItalic === 'boolean'
          ? obj.textItalic
          : DEFAULT_DRAW_UI_PERSISTED.textItalic,
      textAlign: isValidAlign(obj.textAlign)
        ? obj.textAlign
        : DEFAULT_DRAW_UI_PERSISTED.textAlign,
      textBgStyle: isValidBgStyle(obj.textBgStyle)
        ? obj.textBgStyle
        : DEFAULT_DRAW_UI_PERSISTED.textBgStyle,
      gridSnapEnabled:
        typeof obj.gridSnapEnabled === 'boolean'
          ? obj.gridSnapEnabled
          : DEFAULT_DRAW_UI_PERSISTED.gridSnapEnabled,
      toolLocked:
        typeof obj.toolLocked === 'boolean'
          ? obj.toolLocked
          : DEFAULT_DRAW_UI_PERSISTED.toolLocked,
    };
  } catch {
    return { ...DEFAULT_DRAW_UI_PERSISTED };
  }
}

export function saveDrawUiToStorage(state: DrawUiPersistedDefaults): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    // Strip dockOpen explicitly so reloads ALWAYS start closed
    const payload: DrawUiPersistedDefaults = {
      panelOpen: state.panelOpen,
      activeBrush: state.activeBrush,
      activeColor: state.activeColor,
      activeFillColor: state.activeFillColor,
      activeSize: state.activeSize,
      activeOpacity: state.activeOpacity,
      eraserSizePreset: state.eraserSizePreset,
      arrowStartHead: state.arrowStartHead,
      arrowEndHead: state.arrowEndHead,
      arrowRouteStyle: state.arrowRouteStyle,
      arrowLineStyle: state.arrowLineStyle,
      textFontFamily: state.textFontFamily,
      textSizePreset: state.textSizePreset,
      textBold: state.textBold,
      textItalic: state.textItalic,
      textAlign: state.textAlign,
      textBgStyle: state.textBgStyle,
      gridSnapEnabled: state.gridSnapEnabled,
      toolLocked: state.toolLocked,
    };
    window.localStorage.setItem(DRAW_UI_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

export interface CopiedAnnotationStyle {
  color: string;
  fillColor?: string | null;
  strokeWidth?: number;
  opacity: number;
  routeStyle?: ArrowRouteStyle;
  lineStyle?: ArrowLineStyle;
  startHead?: ArrowEndpointCap;
  endHead?: ArrowEndpointCap;
  fontFamily?: TextBoxFontFamily;
  fontSize?: TextBoxSizePreset;
  bold?: boolean;
  italic?: boolean;
  align?: TextBoxAlign;
  bgStyle?: TextBoxBgStyle;
}

export function extractStyleFromAnnotation(
  ann: BoardAnnotation
): CopiedAnnotationStyle {
  if (ann.kind === 'freehand') {
    return {
      color: ann.color,
      strokeWidth: ann.size,
      opacity: ann.opacity,
    };
  }
  if (ann.kind === 'shape') {
    return {
      color: ann.strokeColor,
      fillColor: ann.fillColor,
      strokeWidth: ann.strokeWidth,
      opacity: ann.opacity,
    };
  }
  if (ann.kind === 'arrow') {
    const caps = resolveArrowCaps(ann);
    return {
      color: ann.color,
      strokeWidth: ann.strokeWidth,
      opacity: ann.opacity,
      routeStyle: ann.routeStyle ?? 'straight',
      lineStyle: ann.lineStyle ?? 'solid',
      startHead: caps.startHead,
      endHead: caps.endHead,
    };
  }
  return {
    color: ann.color,
    opacity: ann.opacity,
    fontFamily: ann.fontFamily,
    fontSize: ann.fontSize,
    bold: ann.bold,
    italic: ann.italic,
    align: ann.align,
    bgStyle: ann.bgStyle,
  };
}

export function applyStyleToAnnotation(
  ann: BoardAnnotation,
  style: CopiedAnnotationStyle
): BoardAnnotation {
  if (ann.kind === 'freehand') {
    return {
      ...ann,
      color: style.color,
      size: style.strokeWidth !== undefined ? clampStrokeSize(style.strokeWidth) : ann.size,
      opacity: style.opacity,
    };
  }
  if (ann.kind === 'shape') {
    return {
      ...ann,
      strokeColor: style.color,
      fillColor: shapeSupportsFill(ann.shape)
        ? style.fillColor !== undefined
          ? style.fillColor
          : ann.fillColor
        : null,
      strokeWidth:
        style.strokeWidth !== undefined
          ? clampStrokeSize(style.strokeWidth)
          : ann.strokeWidth,
      opacity: style.opacity,
    };
  }
  if (ann.kind === 'arrow') {
    const caps = resolveArrowCaps(ann);
    const nextEnd = style.endHead ?? caps.endHead;
    return {
      ...ann,
      color: style.color,
      strokeWidth:
        style.strokeWidth !== undefined
          ? clampStrokeSize(style.strokeWidth)
          : ann.strokeWidth,
      opacity: style.opacity,
      routeStyle: style.routeStyle ?? ann.routeStyle ?? 'straight',
      lineStyle: style.lineStyle ?? ann.lineStyle ?? 'solid',
      startHead: style.startHead ?? caps.startHead,
      endHead: nextEnd,
      headStyle: nextEnd === 'open' ? 'open' : 'filled',
    };
  }
  return {
    ...ann,
    color: style.color,
    opacity: style.opacity,
    fontFamily: style.fontFamily ?? ann.fontFamily,
    fontSize: style.fontSize ?? ann.fontSize,
    bold: style.bold ?? ann.bold,
    italic: style.italic ?? ann.italic,
    align: style.align ?? ann.align,
    bgStyle: style.bgStyle ?? ann.bgStyle,
  };
}

export function extractAnnotationPrimaryColor(ann: BoardAnnotation): string {
  return ann.kind === 'shape' ? ann.strokeColor : ann.color;
}

export function isToggleTool(tool: DrawingTool | null): tool is 'hand' | 'eraser' {
  return tool === 'hand' || tool === 'eraser';
}

export function computeNextToggleToolState(params: {
  currentTool: DrawingTool | null;
  previousTool: DrawingTool | null;
  targetToggle: 'hand' | 'eraser';
}): { nextTool: DrawingTool; nextPrevious: DrawingTool | null } {
  const { currentTool, previousTool, targetToggle } = params;
  if (currentTool === targetToggle) {
    const restored =
      previousTool && previousTool !== targetToggle ? previousTool : 'select';
    return { nextTool: restored, nextPrevious: null };
  }
  const savedPrev =
    currentTool && !isToggleTool(currentTool) && currentTool !== 'eyedropper'
      ? currentTool
      : previousTool ?? 'select';
  return { nextTool: targetToggle, nextPrevious: savedPrev };
}

export function resolveDrawToolSelectionState(params: {
  requestedTool: DrawingTool;
  currentTool: DrawingTool | null;
  previousTool: DrawingTool | null;
  activeBrush: FreehandTool;
}): {
  nextTool: DrawingTool;
  nextPrevious: DrawingTool | null;
  nextBrush: FreehandTool;
} {
  const { requestedTool, currentTool, previousTool, activeBrush } = params;
  const nextBrush = isFreehandTool(requestedTool) ? requestedTool : activeBrush;

  if (requestedTool === 'eyedropper') {
    const savedPrev =
      currentTool &&
      currentTool !== 'eyedropper' &&
      !isToggleTool(currentTool)
        ? currentTool
        : previousTool ?? 'select';
    return {
      nextTool: 'eyedropper',
      nextPrevious: savedPrev,
      nextBrush,
    };
  }

  return {
    nextTool: requestedTool,
    nextPrevious: null,
    nextBrush,
  };
}

export function computeEscapeInDockResult(params: {
  dockOpen: boolean;
  isDrawing: boolean;
  isShortcutsDialogOpen: boolean;
  hasOpenContextMenu: boolean;
  hasOpenDockMenu: boolean;
  mobileSheetOpen: boolean;
  activeTool: DrawingTool | null;
  previousTool: DrawingTool | null;
  selectedCount: number;
}): {
  action:
    | 'none'
    | 'cancelGesture'
    | 'closeShortcuts'
    | 'closeContextMenu'
    | 'closeDockMenu'
    | 'closeMobileSheet'
    | 'restoreTool'
    | 'returnToSelect'
    | 'deselect';
  nextTool: DrawingTool | null;
  nextPreviousTool: DrawingTool | null;
} {
  if (!params.dockOpen) {
    return {
      action: 'none',
      nextTool: params.activeTool,
      nextPreviousTool: params.previousTool,
    };
  }
  if (params.isShortcutsDialogOpen) {
    return {
      action: 'closeShortcuts',
      nextTool: params.activeTool,
      nextPreviousTool: params.previousTool,
    };
  }
  if (params.isDrawing) {
    return {
      action: 'cancelGesture',
      nextTool: params.activeTool,
      nextPreviousTool: params.previousTool,
    };
  }
  if (params.hasOpenContextMenu) {
    return {
      action: 'closeContextMenu',
      nextTool: params.activeTool,
      nextPreviousTool: params.previousTool,
    };
  }
  if (params.hasOpenDockMenu) {
    return {
      action: 'closeDockMenu',
      nextTool: params.activeTool,
      nextPreviousTool: params.previousTool,
    };
  }
  if (params.mobileSheetOpen) {
    return {
      action: 'closeMobileSheet',
      nextTool: params.activeTool,
      nextPreviousTool: params.previousTool,
    };
  }
  if (
    params.activeTool === 'hand' ||
    params.activeTool === 'eraser' ||
    params.activeTool === 'eyedropper'
  ) {
    const restored =
      params.previousTool &&
      params.previousTool !== params.activeTool &&
      params.previousTool !== 'eyedropper'
        ? params.previousTool
        : 'select';
    return {
      action: 'restoreTool',
      nextTool: restored,
      nextPreviousTool: null,
    };
  }
  if (params.activeTool !== null && params.activeTool !== 'select') {
    return {
      action: 'returnToSelect',
      nextTool: 'select',
      nextPreviousTool: null,
    };
  }
  if (params.selectedCount > 0) {
    return {
      action: 'deselect',
      nextTool: params.activeTool,
      nextPreviousTool: null,
    };
  }
  return {
    action: 'none',
    nextTool: params.activeTool,
    nextPreviousTool: null,
  };
}

export function getDockToolHint(tool: DrawingTool | null, spacePanActive = false): string {
  if (spacePanActive || tool === 'hand') {
    return 'Drag to pan or orbit per mouse mode. Wheel to zoom. Release Space or press H to return.';
  }
  switch (tool) {
    case 'select':
      return 'Click to select, Shift+Click or drag empty space for box select, right-click for menu, Del to remove.';
    case 'rect':
    case 'diamond':
    case 'ellipse':
    case 'circle':
    case 'triangle':
    case 'star':
      return 'Click and drag to draw shape. Esc to cancel.';
    case 'line':
      return 'Click and drag to draw a straight line. Esc to cancel.';
    case 'arrow':
      return 'Drag to draw an arrow. Hover shapes, notes, photos, or PDFs to connect. Hold Alt to skip snap.';
    case 'pen':
    case 'pencil':
    case 'chalk':
      return 'Drag anywhere on the board to draw freely. Esc to cancel.';
    case 'textbox':
      return 'Click or drag on the board to place text and start typing. Esc to finish.';
    case 'eraser':
      return 'Drag over Pen, Pencil, or Chalk strokes to erase segments. Esc to return.';
    case 'eyedropper':
      return 'Click any drawing, shape, arrow, or text box to sample its colour.';
    default:
      return '';
  }
}

export function getDockToolAnnouncement(
  tool: DrawingTool | null,
  toolLocked: boolean
): string {
  if (!tool) return 'Drawing Dock closed';
  const map: Record<DrawingTool, string> = {
    hand: 'Hand tool',
    select: 'Select tool',
    rect: 'Rectangle tool',
    diamond: 'Diamond tool',
    ellipse: 'Ellipse tool',
    circle: 'Circle tool',
    triangle: 'Triangle tool',
    star: 'Star tool',
    line: 'Line tool',
    arrow: 'Arrow tool',
    pen: 'Pen brush tool',
    pencil: 'Pencil brush tool',
    chalk: 'Chalk brush tool',
    textbox: 'Text tool',
    eraser: 'Eraser tool',
    eyedropper: 'Eyedropper tool',
  };
  return `${map[tool]}${toolLocked ? ', tool lock active' : ''}`;
}
