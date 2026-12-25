import type { BuiltInShapeKind } from './shape';

export type KnownConnectorTargetKind =
  | 'note'
  | 'photo'
  | 'document'
  | 'textbox'
  | 'shape';

/**
 * Open extensible union so future board object types can register magnetic boundaries
 * and anchors without modifying core connector code.
 */
export type ConnectorTargetKind = KnownConnectorTargetKind | (string & {});

export type ConnectorPresetAnchorId =
  | 'top-center'
  | 'bottom-center'
  | 'left-center'
  | 'right-center'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right'
  | 'center';

export type ConnectorAnchorId = ConnectorPresetAnchorId | 'boundary';

export type ArrowRoutingMode = 'direct' | 'elbow' | 'curved' | 'manual';

export interface ConnectorAnchorSpec {
  id: ConnectorPresetAnchorId;
  label: string;
  /** Normalized offset relative to object width/height (-0.5 .. +0.5) */
  localX: number;
  localY: number;
  /** Outward edge direction in object local coordinates */
  normalX: number;
  normalY: number;
}

export const CONNECTOR_ANCHOR_SPECS: ReadonlyArray<ConnectorAnchorSpec> = [
  { id: 'top-center', label: 'Top Center', localX: 0, localY: 0.5, normalX: 0, normalY: 1 },
  { id: 'bottom-center', label: 'Bottom Center', localX: 0, localY: -0.5, normalX: 0, normalY: -1 },
  { id: 'left-center', label: 'Left Center', localX: -0.5, localY: 0, normalX: -1, normalY: 0 },
  { id: 'right-center', label: 'Right Center', localX: 0.5, localY: 0, normalX: 1, normalY: 0 },
  { id: 'top-left', label: 'Top Left', localX: -0.5, localY: 0.5, normalX: -0.7071, normalY: 0.7071 },
  { id: 'top-right', label: 'Top Right', localX: 0.5, localY: 0.5, normalX: 0.7071, normalY: 0.7071 },
  { id: 'bottom-left', label: 'Bottom Left', localX: -0.5, localY: -0.5, normalX: -0.7071, normalY: -0.7071 },
  { id: 'bottom-right', label: 'Bottom Right', localX: 0.5, localY: -0.5, normalX: 0.7071, normalY: -0.7071 },
  { id: 'center', label: 'Center', localX: 0, localY: 0, normalX: 0, normalY: 0 },
] as const;

export const CONNECTOR_ANCHOR_IDS: ReadonlySet<ConnectorPresetAnchorId> = new Set(
  CONNECTOR_ANCHOR_SPECS.map((a) => a.id)
);

export const ALL_CONNECTOR_ANCHOR_IDS: ReadonlySet<ConnectorAnchorId> = new Set<ConnectorAnchorId>([
  ...CONNECTOR_ANCHOR_IDS,
  'boundary',
]);

export interface ConnectorBoundaryPolyline {
  /** Normalized [-0.5..+0.5] local coordinates centered at object origin (+Y up) */
  points: ReadonlyArray<{ x: number; y: number }>;
  closed: boolean;
}

export type ConnectorBoundarySpec =
  | { kind: 'rect' }
  | { kind: 'rounded-rect'; cornerRadiusRatio: number }
  | { kind: 'circle' }
  | { kind: 'ellipse' }
  | { kind: 'pill' }
  | { kind: 'builtin'; shapeKind: BuiltInShapeKind; cornerRadiusRatio?: number }
  | {
      kind: 'custom-svg';
      cacheKey: string;
      svgMarkup: string;
      viewBoxMinX: number;
      viewBoxMinY: number;
      viewBoxWidth: number;
      viewBoxHeight: number;
    }
  | {
      kind: 'polylines';
      polylines: ReadonlyArray<ConnectorBoundaryPolyline>;
    };

export interface ArrowEndpointAttachment {
  targetId: string;
  targetKind: ConnectorTargetKind;
  anchorId: ConnectorAnchorId;
  /** Normalized object-local coordinates (-0.5..+0.5), stable across move, resize & rotation */
  localOffsetX: number;
  localOffsetY: number;
  /** Normalized perimeter position [0, 1) around closed boundary for continuous tracking */
  boundaryT?: number;
  /** Last known board world position for safe detachment if target is removed */
  lastValidX: number;
  lastValidY: number;
}

export interface ConnectorTargetBounds {
  id: string;
  kind: ConnectorTargetKind;
  label: string;
  /** World center X */
  x: number;
  /** World center Y */
  y: number;
  /** Unrotated width in world units */
  width: number;
  /** Unrotated height in world units */
  height: number;
  /** World Z rotation in radians */
  rotation: number;
  /** Shared stacking zIndex for frontmost overlap priority */
  zIndex: number;
  /** Exact geometric boundary descriptor (defaults to rectangle if omitted) */
  boundary?: ConnectorBoundarySpec;
}

export interface ConnectorAnchorPoint {
  anchorId: ConnectorAnchorId;
  label: string;
  x: number;
  y: number;
  normalX: number;
  normalY: number;
  localOffsetX: number;
  localOffsetY: number;
  boundaryT?: number;
}

export interface MagneticSnapCandidate {
  target: ConnectorTargetBounds;
  anchor: ConnectorAnchorPoint;
  allAnchors: ConnectorAnchorPoint[];
  /** Unrotated object-local boundary polylines for crisp shape-aware magnetic highlight */
  boundaryOutline: ReadonlyArray<ConnectorBoundaryPolyline>;
  distanceToEdge: number;
  distanceToAnchor: number;
}

export interface ConnectorObjectAdapter {
  kind: ConnectorTargetKind;
  listTargets: () => ConnectorTargetBounds[];
  getTarget: (id: string) => ConnectorTargetBounds | null;
}

export const ARROW_SNAP_PREFS_STORAGE_KEY = 'beboard.arrowSnap.v1';
export const DEFAULT_CONNECTOR_SNAP_RADIUS = 0.75;
export const MIN_CONNECTOR_SNAP_RADIUS = 0.25;
export const MAX_CONNECTOR_SNAP_RADIUS = 1.6;
