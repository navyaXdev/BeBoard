export type FreehandTool = 'pen' | 'pencil' | 'chalk';
export type ShapeKind =
  | 'rect'
  | 'circle'
  | 'ellipse'
  | 'line'
  | 'star'
  | 'triangle'
  | 'diamond';

export type DrawingTool =
  | 'hand'
  | 'select'
  | FreehandTool
  | 'eraser'
  | ShapeKind
  | 'arrow'
  | 'textbox'
  | 'eyedropper';

export type AnnotationHandleId =
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w'
  | 'rotate'
  | 'start'
  | 'end';

export type AttachmentAnchorKind =
  | 'center'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w'
  | 'nw';

export type ArrowTargetKind = 'annotation' | 'note' | 'photo' | 'document';

export interface ArrowBinding {
  /** Target category: 'annotation' (default if omitted) or pinned board items ('note' | 'photo' | 'document') */
  targetKind?: ArrowTargetKind;
  targetId: string;
  /** Normalized offset [-0.5..0.5] relative to target unrotated box so resizing/rotation stay exact */
  localX: number;
  localY: number;
  anchor?: AttachmentAnchorKind;
}

export interface StrokePoint {
  x: number;
  y: number;
}

/**
 * World-space freehand drawing annotation pinned directly onto the board plane.
 * Preserves Phase 1 `DrawingStroke` shape identically for seamless persistence migration.
 */
export interface FreehandStroke {
  id: string;
  kind: 'freehand';
  tool: FreehandTool;
  color: string; // normalized #RRGGBB
  /** World-unit stroke width (diameter) */
  size: number;
  opacity: number;
  points: StrokePoint[];
  createdAt: number;
}

/** Backward-compatible alias for Phase 1 imports. */
export type DrawingStroke = FreehandStroke;

export interface ShapeAnnotation {
  id: string;
  kind: 'shape';
  shape: ShapeKind;
  /** World-space endpoints (`line`) or bounding corners (`rect`, `circle`, `ellipse`, `star`, `triangle`, `diamond`) */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strokeColor: string;
  strokeWidth: number;
  /** `null` means transparent / outline-only */
  fillColor: string | null;
  opacity: number;
  /** Optional world-plane Z rotation in radians (for closed shapes) */
  rotation?: number;
  createdAt: number;
}

export type ArrowHeadStyle = 'filled' | 'open';
export type ArrowEndpointCap = 'none' | 'filled' | 'open';
export type ArrowRouteStyle = 'straight' | 'curved' | 'elbow';
export type ArrowLineStyle = 'solid' | 'dashed' | 'dotted';

export interface ArrowAnnotation {
  id: string;
  kind: 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
  /** Legacy Phase 2/3 field maintained cleanly for backward compatibility */
  headStyle: ArrowHeadStyle;
  startHead?: ArrowEndpointCap;
  endHead?: ArrowEndpointCap;
  routeStyle?: ArrowRouteStyle;
  lineStyle?: ArrowLineStyle;
  opacity: number;
  startBinding?: ArrowBinding | null;
  endBinding?: ArrowBinding | null;
  createdAt: number;
}

export type TextBoxFontFamily =
  | 'caveat'
  | 'barlow-condensed'
  | 'ibm-plex-mono'
  | 'oswald';

export type TextBoxSizePreset = 's' | 'm' | 'l' | 'xl';
export type TextBoxAlign = 'left' | 'center' | 'right';
export type TextBoxBgStyle = 'transparent' | 'paper' | 'highlight';

export interface TextAnnotation {
  id: string;
  kind: 'textbox';
  /** World-space center coordinate on board plane */
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontSize: TextBoxSizePreset;
  fontFamily: TextBoxFontFamily;
  color: string;
  bold: boolean;
  italic: boolean;
  align: TextBoxAlign;
  bgStyle: TextBoxBgStyle;
  opacity: number;
  /** Optional world-plane Z rotation in radians */
  rotation?: number;
  createdAt: number;
}

export type BoardAnnotation =
  | FreehandStroke
  | ShapeAnnotation
  | ArrowAnnotation
  | TextAnnotation;

export const DRAWINGS_STORAGE_KEY = 'beboard.drawings.v1';
export const DRAW_UI_STORAGE_KEY = 'beboard.drawui.v1';
export const DRAW_RECENT_COLORS_STORAGE_KEY = 'beboard.drawcolors.v1';
export const BOARD_SURFACE_HEX = '#153125';
export const MAX_DRAWING_STROKES = 400; // Legacy export preserved for Phase 1 callers
export const MAX_ANNOTATIONS = 600;
export const MAX_POINTS_PER_STROKE = 1500;
export const MAX_DRAWING_HISTORY = 50;
export const MAX_TEXTBOX_CHARS = 500;
export const DRAWING_BOARD_MARGIN = 0.06;
export const DRAWING_SURFACE_Z = 0.006; // Flush above grid (0.004) and below items (0.019+)
export const SHAPES_SURFACE_Z = 0.0075;
export const ARROWS_SURFACE_Z = 0.0085;
export const TEXTBOX_SURFACE_Z = 0.0095;
export const SELECTION_OVERLAY_Z = 0.011;

export const MIN_STROKE_SIZE = 0.018;
export const MAX_STROKE_SIZE = 0.22;
export const MIN_SHAPE_SIZE = 0.14;
export const MIN_ARROW_LENGTH = 0.14;
export const MIN_TEXTBOX_WIDTH = 1.0;
export const MAX_TEXTBOX_WIDTH = 16.0;
export const MIN_TEXTBOX_HEIGHT = 0.55;
export const MAX_TEXTBOX_HEIGHT = 10.0;
export const DEFAULT_TEXTBOX_WIDTH = 3.0;
export const DEFAULT_TEXTBOX_HEIGHT = 1.2;
export const BOARD_GRID_SNAP_STEP = 0.25;

export const ARROW_STYLE_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  routeStyle: ArrowRouteStyle;
  lineStyle: ArrowLineStyle;
  startHead: ArrowEndpointCap;
  endHead: ArrowEndpointCap;
}> = [
  { id: 'straight', label: 'Straight', routeStyle: 'straight', lineStyle: 'solid', startHead: 'none', endHead: 'filled' },
  { id: 'double', label: 'Double', routeStyle: 'straight', lineStyle: 'solid', startHead: 'filled', endHead: 'filled' },
  { id: 'open', label: 'Open', routeStyle: 'straight', lineStyle: 'solid', startHead: 'none', endHead: 'open' },
  { id: 'dashed', label: 'Dashed', routeStyle: 'straight', lineStyle: 'dashed', startHead: 'none', endHead: 'filled' },
  { id: 'dotted', label: 'Dotted', routeStyle: 'straight', lineStyle: 'dotted', startHead: 'none', endHead: 'filled' },
  { id: 'curved', label: 'Curved', routeStyle: 'curved', lineStyle: 'solid', startHead: 'none', endHead: 'filled' },
  { id: 'elbow', label: 'Elbow', routeStyle: 'elbow', lineStyle: 'solid', startHead: 'none', endHead: 'filled' },
  { id: 'plain-line', label: 'Line', routeStyle: 'straight', lineStyle: 'solid', startHead: 'none', endHead: 'none' },
];

export function resolveArrowCaps(ann: Pick<ArrowAnnotation, 'headStyle' | 'startHead' | 'endHead'>): {
  startHead: ArrowEndpointCap;
  endHead: ArrowEndpointCap;
} {
  return {
    startHead: ann.startHead ?? 'none',
    endHead: ann.endHead ?? ann.headStyle ?? 'filled',
  };
}

export function getTextBoxFontCss(family: TextBoxFontFamily): {
  cssFamily: string;
  supportsItalic: boolean;
} {
  const found = TEXTBOX_FONT_OPTIONS.find((f) => f.id === family) ?? TEXTBOX_FONT_OPTIONS[0];
  return { cssFamily: found.cssFamily, supportsItalic: found.supportsItalic };
}
export const ROTATE_HANDLE_OFFSET = 0.34;

export type EraserSizePreset = 'small' | 'medium' | 'large';

export const ERASER_SIZE_PRESETS: ReadonlyArray<{
  id: EraserSizePreset;
  label: string;
  /** Screen-relative world scaling factor multiplied by camera distance & tan(fov/2) */
  screenFraction: number;
  /** Fallback fixed world radius when no camera projection is available */
  fallbackWorldRadius: number;
}> = [
  { id: 'small', label: 'Small', screenFraction: 0.014, fallbackWorldRadius: 0.14 },
  { id: 'medium', label: 'Med', screenFraction: 0.026, fallbackWorldRadius: 0.28 },
  { id: 'large', label: 'Large', screenFraction: 0.044, fallbackWorldRadius: 0.48 },
];

export const DRAWING_TOOL_CONFIG: Record<
  FreehandTool,
  { id: FreehandTool; label: string; defaultOpacity: number; defaultColor: string }
> = {
  pen: {
    id: 'pen',
    label: 'Pen',
    defaultOpacity: 0.96,
    defaultColor: '#F2F0E6',
  },
  pencil: {
    id: 'pencil',
    label: 'Pencil',
    defaultOpacity: 0.84,
    defaultColor: '#EADBB8',
  },
  chalk: {
    id: 'chalk',
    label: 'Chalk',
    defaultOpacity: 0.92,
    defaultColor: '#F2F0E6',
  },
};

export const SHAPE_TOOL_LIST: ReadonlyArray<{
  id: ShapeKind;
  label: string;
  supportsFill: boolean;
}> = [
  { id: 'rect', label: 'Rect', supportsFill: true },
  { id: 'circle', label: 'Circle', supportsFill: true },
  { id: 'ellipse', label: 'Ellipse', supportsFill: true },
  { id: 'line', label: 'Line', supportsFill: false },
  { id: 'star', label: 'Star', supportsFill: true },
  { id: 'triangle', label: 'Triangle', supportsFill: true },
  { id: 'diamond', label: 'Diamond', supportsFill: true },
];

export const TEXTBOX_FONT_OPTIONS: ReadonlyArray<{
  id: TextBoxFontFamily;
  label: string;
  cssFamily: string;
  supportsItalic: boolean;
}> = [
  { id: 'caveat', label: 'Caveat', cssFamily: "'Caveat', cursive", supportsItalic: false },
  {
    id: 'barlow-condensed',
    label: 'Barlow',
    cssFamily: "'Barlow Condensed', system-ui, sans-serif",
    supportsItalic: true,
  },
  {
    id: 'ibm-plex-mono',
    label: 'Mono',
    cssFamily: "'IBM Plex Mono', monospace",
    supportsItalic: true,
  },
  {
    id: 'oswald',
    label: 'Oswald',
    cssFamily: "'Oswald', Impact, sans-serif",
    supportsItalic: false,
  },
];

export const TEXTBOX_SIZE_WORLD_HEIGHT: Record<TextBoxSizePreset, number> = {
  s: 0.22,
  m: 0.30,
  l: 0.42,
  xl: 0.56,
};

export const DRAWING_COLORS: ReadonlyArray<{ id: string; hex: string; label: string }> = [
  { id: 'chalk-white', hex: '#F2F0E6', label: 'Chalk White' },
  { id: 'chalk-yellow', hex: '#F6D860', label: 'Yellow' },
  { id: 'chalk-pink', hex: '#F29DB8', label: 'Pink' },
  { id: 'chalk-sky', hex: '#8EC9F2', label: 'Sky' },
  { id: 'chalk-orange', hex: '#F2A65A', label: 'Orange' },
  { id: 'chalk-mint', hex: '#A8E0B0', label: 'Mint' },
];

/**
 * Returns true when pinned board items (Notes, Photos, PDFs, Ropes) must stay inert so drawing
 * creation, erasing, or color-sampling gestures never select or drag them.
 * Keeps `Select` (and `null`) interactive with items as before.
 */
export function isBoardItemInertForDrawTool(
  tool: DrawingTool | null,
  spacePanActive = false
): boolean {
  if (spacePanActive) return true;
  if (tool === null || tool === 'select') return false;
  return true;
}

export const DRAWING_THICKNESS_PRESETS: ReadonlyArray<{
  id: 'fine' | 'medium' | 'bold';
  label: string;
  size: number;
}> = [
  { id: 'fine', label: 'Fine', size: 0.028 },
  { id: 'medium', label: 'Med', size: 0.058 },
  { id: 'bold', label: 'Bold', size: 0.11 },
];

export function isFreehandTool(tool: DrawingTool | null): tool is FreehandTool {
  return tool === 'pen' || tool === 'pencil' || tool === 'chalk';
}

export function isShapeTool(tool: DrawingTool | null): tool is ShapeKind {
  return (
    tool === 'rect' ||
    tool === 'circle' ||
    tool === 'ellipse' ||
    tool === 'line' ||
    tool === 'star' ||
    tool === 'triangle' ||
    tool === 'diamond'
  );
}

export function shapeSupportsFill(shape: ShapeKind): boolean {
  return shape !== 'line';
}

export function isFreehandStroke(item: BoardAnnotation): item is FreehandStroke {
  return item.kind === 'freehand';
}

export function clampStrokeSize(size: number): number {
  if (!Number.isFinite(size)) return DRAWING_THICKNESS_PRESETS[1].size;
  return Math.max(MIN_STROKE_SIZE, Math.min(MAX_STROKE_SIZE, size));
}

export function normalizeDrawingColor(raw: unknown): string {
  if (typeof raw !== 'string') return '#F4F1EA';
  const trimmed = raw.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9A-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#F4F1EA';
}

export function normalizeOptionalColor(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9A-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export function clampTextBoxText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').slice(0, MAX_TEXTBOX_CHARS);
}
