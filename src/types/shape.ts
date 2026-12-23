export type BuiltInShapeKind =
  | 'rectangle'
  | 'rounded-rectangle'
  | 'circle'
  | 'ellipse'
  | 'triangle'
  | 'right-triangle'
  | 'diamond'
  | 'parallelogram'
  | 'trapezoid'
  | 'pentagon'
  | 'hexagon'
  | 'octagon'
  | 'star-5'
  | 'star-6'
  | 'line'
  | 'single-arrow'
  | 'double-arrow'
  | 'curved-arrow'
  | 'speech-bubble'
  | 'bracket';

export type ShapeStrokeDash = 'solid' | 'dashed' | 'dotted';

export interface BuiltInShapeDefinition {
  kind: BuiltInShapeKind;
  label: string;
  category: 'basic' | 'polygon' | 'line-arrow' | 'callout';
  supportsFill: boolean;
  isLineLike: boolean;
  isArrow: boolean;
  supportsCurve: boolean;
  supportsCornerRadius: boolean;
  defaultAspectLocked: boolean;
  defaultWidth: number;
  defaultHeight: number;
}

/**
 * Exact 20 built-in shapes required by the BeBoard Shape System.
 */
export const BUILT_IN_SHAPES: ReadonlyArray<BuiltInShapeDefinition> = [
  {
    kind: 'rectangle',
    label: 'Rectangle',
    category: 'basic',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.0,
    defaultHeight: 2.0,
  },
  {
    kind: 'rounded-rectangle',
    label: 'Rounded Rectangle',
    category: 'basic',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: true,
    defaultAspectLocked: false,
    defaultWidth: 3.0,
    defaultHeight: 2.0,
  },
  {
    kind: 'circle',
    label: 'Circle',
    category: 'basic',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: true,
    defaultWidth: 2.4,
    defaultHeight: 2.4,
  },
  {
    kind: 'ellipse',
    label: 'Ellipse',
    category: 'basic',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.2,
    defaultHeight: 2.0,
  },
  {
    kind: 'triangle',
    label: 'Triangle',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.6,
    defaultHeight: 2.3,
  },
  {
    kind: 'right-triangle',
    label: 'Right Triangle',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.6,
    defaultHeight: 2.3,
  },
  {
    kind: 'diamond',
    label: 'Diamond',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.4,
    defaultHeight: 2.6,
  },
  {
    kind: 'parallelogram',
    label: 'Parallelogram',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.2,
    defaultHeight: 2.0,
  },
  {
    kind: 'trapezoid',
    label: 'Trapezoid',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.2,
    defaultHeight: 2.0,
  },
  {
    kind: 'pentagon',
    label: 'Pentagon',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.5,
    defaultHeight: 2.4,
  },
  {
    kind: 'hexagon',
    label: 'Hexagon',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.6,
    defaultHeight: 2.3,
  },
  {
    kind: 'octagon',
    label: 'Octagon',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.5,
    defaultHeight: 2.5,
  },
  {
    kind: 'star-5',
    label: 'Five-Point Star',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.6,
    defaultHeight: 2.5,
  },
  {
    kind: 'star-6',
    label: 'Six-Point Star',
    category: 'polygon',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 2.6,
    defaultHeight: 2.6,
  },
  {
    kind: 'line',
    label: 'Line',
    category: 'line-arrow',
    supportsFill: false,
    isLineLike: true,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.6,
    defaultHeight: 0.4,
  },
  {
    kind: 'single-arrow',
    label: 'Single Arrow',
    category: 'line-arrow',
    supportsFill: false,
    isLineLike: true,
    isArrow: true,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.6,
    defaultHeight: 0.65,
  },
  {
    kind: 'double-arrow',
    label: 'Double Arrow',
    category: 'line-arrow',
    supportsFill: false,
    isLineLike: true,
    isArrow: true,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.6,
    defaultHeight: 0.65,
  },
  {
    kind: 'curved-arrow',
    label: 'Curved Arrow',
    category: 'line-arrow',
    supportsFill: false,
    isLineLike: true,
    isArrow: true,
    supportsCurve: true,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 3.6,
    defaultHeight: 1.5,
  },
  {
    kind: 'speech-bubble',
    label: 'Speech Bubble',
    category: 'callout',
    supportsFill: true,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: true,
    defaultAspectLocked: false,
    defaultWidth: 3.2,
    defaultHeight: 2.2,
  },
  {
    kind: 'bracket',
    label: 'Bracket',
    category: 'callout',
    supportsFill: false,
    isLineLike: false,
    isArrow: false,
    supportsCurve: false,
    supportsCornerRadius: false,
    defaultAspectLocked: false,
    defaultWidth: 1.4,
    defaultHeight: 2.8,
  },
] as const;

export const BUILT_IN_SHAPE_MAP: Readonly<Record<BuiltInShapeKind, BuiltInShapeDefinition>> =
  BUILT_IN_SHAPES.reduce(
    (acc, def) => {
      acc[def.kind] = def;
      return acc;
    },
    {} as Record<BuiltInShapeKind, BuiltInShapeDefinition>
  );

export type CustomShapeFormat = 'svg';

export interface CustomShapeAsset {
  id: string;
  name: string;
  format: CustomShapeFormat;
  /** Strictly sanitized standalone SVG markup */
  svgMarkup: string;
  viewBoxMinX: number;
  viewBoxMinY: number;
  viewBoxWidth: number;
  viewBoxHeight: number;
  /** Original width / height aspect ratio */
  aspect: number;
  createdAt: number;
}

export interface BoardShape {
  id: string;
  shapeType: 'builtin' | 'custom';
  builtInKind?: BuiltInShapeKind;
  customShapeId?: string;
  label?: string;
  /** Fixed board world coordinates (never shifted on board resize) */
  x: number;
  y: number;
  width: number;
  height: number;
  /** World-plane Z rotation in radians */
  rotation: number;
  /** Interior fill HEX color or null (transparent / outline-only) */
  fillColor: string | null;
  /** Independent backing/background surface HEX color or null (where supported, e.g. custom SVG) */
  backgroundColor: string | null;
  /** Outline / border HEX color or null */
  strokeColor: string | null;
  /** World-unit stroke width */
  strokeWidth: number;
  /** Opacity in [0.1 .. 1] */
  opacity: number;
  strokeDash: ShapeStrokeDash;
  arrowheadScale: number;
  curveAmount: number;
  cornerRadiusRatio: number;
  lockAspect: boolean;
  locked: boolean;
  zIndex: number;
  createdAt: number;
}

export const SHAPES_STORAGE_KEY = 'beboard.shapes.v1';
export const CUSTOM_SHAPES_STORAGE_KEY = 'beboard.customShapes.v1';
export const MAX_BOARD_SHAPES = 250;
export const MAX_CUSTOM_SHAPE_ASSETS = 40;
export const MAX_SVG_FILE_BYTES = 256 * 1024; // 256 KB
export const SHAPE_BOARD_MARGIN = 0.24;
export const MIN_SHAPE_EXTENT = 0.35;
export const MAX_SHAPE_EXTENT = 24.0;
export const MIN_SHAPE_STROKE_WIDTH = 0.02;
export const MAX_SHAPE_STROKE_WIDTH = 0.28;
export const DEFAULT_SHAPE_STROKE_WIDTH = 0.06;
export const DEFAULT_SHAPE_STROKE_COLOR = '#EADBB8';
export const DEFAULT_SHAPE_FILL_COLOR = '#C9A46A';
export const DEFAULT_SHAPE_BACKGROUND_COLOR: string | null = null;

export function shapeSupportsBackground(
  shape: Pick<BoardShape, 'shapeType'>
): boolean {
  return shape.shapeType === 'custom';
}

export const SHAPE_COLOR_SWATCHES = [
  '#EADBB8',
  '#F2F0E6',
  '#C9A46A',
  '#EFE29C',
  '#E07A5F',
  '#B3261E',
  '#3D7BB8',
  '#4F9D69',
  '#2B2118',
] as const;

export function getShapeDefinition(
  kind: BuiltInShapeKind | undefined
): BuiltInShapeDefinition {
  if (kind && kind in BUILT_IN_SHAPE_MAP) {
    return BUILT_IN_SHAPE_MAP[kind];
  }
  return BUILT_IN_SHAPE_MAP.rectangle;
}
