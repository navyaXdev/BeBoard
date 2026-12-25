import type {
  ArrowEndpointAttachment,
  ArrowRoutingMode,
} from './connector';

export type ArrowCreationMode =
  | 'straight'
  | 'double'
  | 'curved'
  | 'multi-point'
  | 'elbow'
  | 'branch'
  | 'freeform';

export type ArrowheadStyle =
  | 'triangle'
  | 'open'
  | 'stealth'
  | 'diamond'
  | 'circle'
  | 'bar'
  | 'none';

export type ArrowSegmentKind = 'straight' | 'curved' | 'elbow';
export type ArrowDashStyle = 'solid' | 'dashed' | 'dotted';
export type ArrowLineCap = 'round' | 'butt' | 'square';
export type ArrowLineJoin = 'miter' | 'round' | 'bevel';

export type ArrowInteractionMode =
  | 'select'
  | 'create'
  | 'edit-path'
  | 'add-point'
  | 'add-branch'
  | 'delete-point';

export interface ArrowControlHandleOffset {
  dx: number;
  dy: number;
}

export interface ArrowPathNode {
  id: string;
  /** Fixed board world coordinates on BOARD_FRONT_Z plane */
  x: number;
  y: number;
  /** Incoming cubic Bezier tangent offset relative to (x, y) */
  handleIn?: ArrowControlHandleOffset | null;
  /** Outgoing cubic Bezier tangent offset relative to (x, y) */
  handleOut?: ArrowControlHandleOffset | null;
}

export interface ArrowSegmentSpec {
  id: string;
  kind: ArrowSegmentKind;
  /** Orthogonal split ratio in [0.1, 0.9] for 'elbow' segments */
  elbowRatio?: number;
  /** Starting axis ('h' or 'v') for orthogonal 'elbow' segments */
  elbowFirstAxis?: 'h' | 'v';
}

export interface ArrowBranchAttachment {
  parentArrowId: string;
  segmentIndex: number;
  /** Parametric offset along segment in [0, 1] */
  t: number;
}

export interface BoardArrow {
  id: string;
  mode: ArrowCreationMode;
  label?: string;
  nodes: ArrowPathNode[];
  segments: ArrowSegmentSpec[];
  attachment: ArrowBranchAttachment | null;
  routingMode: ArrowRoutingMode;
  startConnection: ArrowEndpointAttachment | null;
  endConnection: ArrowEndpointAttachment | null;
  color: string;
  strokeWidth: number;
  opacity: number;
  dashStyle: ArrowDashStyle;
  lineCap: ArrowLineCap;
  lineJoin: ArrowLineJoin;
  startHead: ArrowheadStyle;
  endHead: ArrowheadStyle;
  intermediateHead: ArrowheadStyle;
  arrowheadSize: number;
  locked: boolean;
  zIndex: number;
  createdAt: number;
}

export interface ArrowCreationModeSpec {
  mode: ArrowCreationMode;
  label: string;
  description: string;
  hint: string;
}

export const ARROW_CREATION_MODES: ReadonlyArray<ArrowCreationModeSpec> = [
  {
    mode: 'straight',
    label: 'Straight',
    description: 'Direct two-point arrow',
    hint: 'Click and drag (or click two points) on the board',
  },
  {
    mode: 'double',
    label: 'Double-Headed',
    description: 'Bidirectional arrow with both arrowheads',
    hint: 'Click and drag to connect both ways',
  },
  {
    mode: 'curved',
    label: 'Curved',
    description: 'Smooth cubic Bezier curved arrow',
    hint: 'Click and drag; edit Bezier handles afterward',
  },
  {
    mode: 'multi-point',
    label: 'Multi-Point',
    description: 'Chain waypoints with bends',
    hint: 'Click waypoints along the board; Double-Click or Enter to finish',
  },
  {
    mode: 'elbow',
    label: 'Elbow',
    description: 'Orthogonal H/V connector arrow',
    hint: 'Click and drag or chain orthogonal segments',
  },
  {
    mode: 'branch',
    label: 'Branching',
    description: 'Fork a new branch from any arrow path',
    hint: 'Click anywhere along an existing arrow, then drag or click endpoint',
  },
  {
    mode: 'freeform',
    label: 'Freeform',
    description: 'Draw a smooth continuous hand-drawn path',
    hint: 'Hold left mouse/touch and draw freely',
  },
];

export interface ArrowheadStyleSpec {
  style: ArrowheadStyle;
  label: string;
}

export const ARROWHEAD_STYLES: ReadonlyArray<ArrowheadStyleSpec> = [
  { style: 'triangle', label: 'Triangle' },
  { style: 'open', label: 'Open Arrow' },
  { style: 'stealth', label: 'Stealth' },
  { style: 'diamond', label: 'Diamond' },
  { style: 'circle', label: 'Circle' },
  { style: 'bar', label: 'Bar' },
  { style: 'none', label: 'None' },
];

export const ARROWS_STORAGE_KEY = 'beboard.arrows.v1';
export const MAX_BOARD_ARROWS = 300;
export const MAX_ARROW_POINTS = 64;
export const ARROW_BOARD_MARGIN = 0.24;
export const MIN_ARROW_STROKE_WIDTH = 0.025;
export const MAX_ARROW_STROKE_WIDTH = 0.24;
export const DEFAULT_ARROW_STROKE_WIDTH = 0.075;
export const MIN_ARROWHEAD_SIZE = 0.6;
export const MAX_ARROWHEAD_SIZE = 2.4;
export const DEFAULT_ARROWHEAD_SIZE = 1.05;
export const DEFAULT_ARROW_COLOR = '#EADBB8';

export const ARROW_COLOR_SWATCHES = [
  '#EADBB8',
  '#F2F0E6',
  '#EFE29C',
  '#B3261E',
  '#E07A5F',
  '#3D7BB8',
  '#4F9D69',
  '#C9A46A',
  '#2B2118',
] as const;
