import { create } from 'zustand';
import type { BoardBounds } from '../types/board';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  ARROWS_STORAGE_KEY,
  ARROW_COLOR_SWATCHES,
  type ArrowBranchAttachment,
  type ArrowCreationMode,
  type ArrowDashStyle,
  type ArrowInteractionMode,
  type ArrowLineCap,
  type ArrowLineJoin,
  type ArrowPathNode,
  type ArrowSegmentKind,
  type ArrowSegmentSpec,
  type ArrowheadStyle,
  type BoardArrow,
  DEFAULT_ARROWHEAD_SIZE,
  DEFAULT_ARROW_COLOR,
  DEFAULT_ARROW_STROKE_WIDTH,
  MAX_ARROW_POINTS,
  MAX_ARROW_STROKE_WIDTH,
  MAX_ARROWHEAD_SIZE,
  MAX_BOARD_ARROWS,
  MIN_ARROW_STROKE_WIDTH,
  MIN_ARROWHEAD_SIZE,
} from '../types/arrow';
import {
  ALL_CONNECTOR_ANCHOR_IDS,
  ARROW_SNAP_PREFS_STORAGE_KEY,
  type ArrowEndpointAttachment,
  type ArrowRoutingMode,
  type ConnectorAnchorId,
  type ConnectorAnchorPoint,
  type ConnectorTargetBounds,
  type ConnectorTargetKind,
  DEFAULT_CONNECTOR_SNAP_RADIUS,
  MAX_CONNECTOR_SNAP_RADIUS,
  MIN_CONNECTOR_SNAP_RADIUS,
} from '../types/connector';
import {
  clampArrowPointToBoard,
  clampNumber,
  computeDefaultCurvedHandles,
  evaluateSegmentPointAndTangent,
  findClosestPointOnArrow,
  getArrowBoundingBox,
  insertPointIntoArrowPath,
  makeArrowUid,
  remapAttachmentOnParentDelete,
  remapAttachmentOnParentInsert,
  removePointFromArrowPath,
  rotateArrowNodes,
  simplifyFreeformToArrowPath,
  translateArrowNodesClamped,
  type Vec2,
} from '../utils/arrowPath';
import {
  buildEndpointAttachment,
  getConnectorTargetBounds,
  listAllConnectorTargets,
  resolveBoundaryPointAtPerimeterT,
  resolveTargetAnchorPoint,
  subscribeConnectorObjectEvents,
} from '../utils/connectorAnchors';
import { ensureDefaultConnectorAdaptersRegistered } from '../utils/connectorAdapters';
import { routeConnectedArrowPath } from '../utils/connectorRouting';
import {
  RAISE_ON_INTERACT,
  allocateDuplicateLayerZ,
  allocateTopLayerZ,
  clearOtherLayerSelections,
  type LayerItemRef,
  registerLayerStoreAdapter,
} from '../utils/layerOrder';
import { normalizeHexColor } from '../utils/noteColors';
import { syncZOrderWatermark } from '../utils/zOrder';

export const MAX_ARROW_HISTORY = 50;

const VALID_CREATION_MODES = new Set<ArrowCreationMode>([
  'straight',
  'double',
  'curved',
  'multi-point',
  'elbow',
  'branch',
  'freeform',
]);

const VALID_HEAD_STYLES = new Set<ArrowheadStyle>([
  'triangle',
  'open',
  'stealth',
  'diamond',
  'circle',
  'bar',
  'none',
]);

const VALID_ROUTING_MODES = new Set<ArrowRoutingMode>([
  'direct',
  'elbow',
  'curved',
  'manual',
]);

function cloneEndpointAttachment(
  att: ArrowEndpointAttachment | null | undefined
): ArrowEndpointAttachment | null {
  return att ? { ...att } : null;
}

function endpointAttachmentsEqual(
  a: ArrowEndpointAttachment | null | undefined,
  b: ArrowEndpointAttachment | null | undefined
): boolean {
  const aa = a ?? null;
  const bb = b ?? null;
  if ((aa === null) !== (bb === null)) return false;
  if (!aa || !bb) return true;
  return (
    aa.targetId === bb.targetId &&
    aa.targetKind === bb.targetKind &&
    aa.anchorId === bb.anchorId &&
    Math.abs(aa.localOffsetX - bb.localOffsetX) <= 1e-6 &&
    Math.abs(aa.localOffsetY - bb.localOffsetY) <= 1e-6 &&
    Math.abs(aa.lastValidX - bb.lastValidX) <= 1e-6 &&
    Math.abs(aa.lastValidY - bb.lastValidY) <= 1e-6
  );
}

function parseEndpointAttachment(raw: unknown): ArrowEndpointAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.targetId !== 'string' ||
    !o.targetId ||
    typeof o.targetKind !== 'string' ||
    !o.targetKind ||
    typeof o.anchorId !== 'string' ||
    !ALL_CONNECTOR_ANCHOR_IDS.has(o.anchorId as ConnectorAnchorId) ||
    typeof o.lastValidX !== 'number' ||
    !Number.isFinite(o.lastValidX) ||
    typeof o.lastValidY !== 'number' ||
    !Number.isFinite(o.lastValidY)
  ) {
    return null;
  }
  return {
    targetId: o.targetId,
    targetKind: o.targetKind as ConnectorTargetKind,
    anchorId: o.anchorId as ConnectorAnchorId,
    localOffsetX:
      typeof o.localOffsetX === 'number' && Number.isFinite(o.localOffsetX)
        ? clampNumber(o.localOffsetX, -0.5, 0.5)
        : 0,
    localOffsetY:
      typeof o.localOffsetY === 'number' && Number.isFinite(o.localOffsetY)
        ? clampNumber(o.localOffsetY, -0.5, 0.5)
        : 0,
    boundaryT:
      typeof o.boundaryT === 'number' && Number.isFinite(o.boundaryT)
        ? (((o.boundaryT % 1) + 1) % 1)
        : undefined,
    lastValidX: o.lastValidX,
    lastValidY: o.lastValidY,
  };
}

function cloneNode(n: ArrowPathNode): ArrowPathNode {
  return {
    id: n.id,
    x: n.x,
    y: n.y,
    handleIn: n.handleIn ? { dx: n.handleIn.dx, dy: n.handleIn.dy } : null,
    handleOut: n.handleOut ? { dx: n.handleOut.dx, dy: n.handleOut.dy } : null,
  };
}

function cloneArrow(arrow: BoardArrow): BoardArrow {
  return {
    ...arrow,
    nodes: arrow.nodes.map(cloneNode),
    segments: arrow.segments.map((s) => ({ ...s })),
    attachment: arrow.attachment ? { ...arrow.attachment } : null,
    startConnection: cloneEndpointAttachment(arrow.startConnection),
    endConnection: cloneEndpointAttachment(arrow.endConnection),
  };
}

function cloneArrows(arrows: ReadonlyArray<BoardArrow>): BoardArrow[] {
  return arrows.map(cloneArrow);
}

function arrowsEqual(
  a: ReadonlyArray<BoardArrow>,
  b: ReadonlyArray<BoardArrow>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const aa = a[i];
    const bb = b[i];
    if (
      aa.id !== bb.id ||
      aa.mode !== bb.mode ||
      aa.routingMode !== bb.routingMode ||
      aa.color !== bb.color ||
      aa.strokeWidth !== bb.strokeWidth ||
      aa.opacity !== bb.opacity ||
      aa.dashStyle !== bb.dashStyle ||
      aa.lineCap !== bb.lineCap ||
      aa.lineJoin !== bb.lineJoin ||
      aa.startHead !== bb.startHead ||
      aa.endHead !== bb.endHead ||
      aa.intermediateHead !== bb.intermediateHead ||
      aa.arrowheadSize !== bb.arrowheadSize ||
      aa.locked !== bb.locked ||
      aa.zIndex !== bb.zIndex ||
      aa.nodes.length !== bb.nodes.length ||
      aa.segments.length !== bb.segments.length
    ) {
      return false;
    }
    if (
      !endpointAttachmentsEqual(aa.startConnection, bb.startConnection) ||
      !endpointAttachmentsEqual(aa.endConnection, bb.endConnection)
    ) {
      return false;
    }
    if (
      (aa.attachment === null) !== (bb.attachment === null) ||
      (aa.attachment &&
        bb.attachment &&
        (aa.attachment.parentArrowId !== bb.attachment.parentArrowId ||
          aa.attachment.segmentIndex !== bb.attachment.segmentIndex ||
          Math.abs(aa.attachment.t - bb.attachment.t) > 1e-6))
    ) {
      return false;
    }
    for (let j = 0; j < aa.nodes.length; j++) {
      const na = aa.nodes[j];
      const nb = bb.nodes[j];
      if (
        na.id !== nb.id ||
        Math.abs(na.x - nb.x) > 1e-6 ||
        Math.abs(na.y - nb.y) > 1e-6 ||
        Math.abs((na.handleIn?.dx ?? 0) - (nb.handleIn?.dx ?? 0)) > 1e-6 ||
        Math.abs((na.handleIn?.dy ?? 0) - (nb.handleIn?.dy ?? 0)) > 1e-6 ||
        Math.abs((na.handleOut?.dx ?? 0) - (nb.handleOut?.dx ?? 0)) > 1e-6 ||
        Math.abs((na.handleOut?.dy ?? 0) - (nb.handleOut?.dy ?? 0)) > 1e-6 ||
        Boolean(na.handleIn) !== Boolean(nb.handleIn) ||
        Boolean(na.handleOut) !== Boolean(nb.handleOut)
      ) {
        return false;
      }
    }
    for (let j = 0; j < aa.segments.length; j++) {
      const sa = aa.segments[j];
      const sb = bb.segments[j];
      if (
        sa.id !== sb.id ||
        sa.kind !== sb.kind ||
        sa.elbowRatio !== sb.elbowRatio ||
        sa.elbowFirstAxis !== sb.elbowFirstAxis
      ) {
        return false;
      }
    }
  }
  return true;
}

function wouldCreateBranchCycle(
  arrows: ReadonlyArray<BoardArrow>,
  childId: string,
  candidateParentId: string
): boolean {
  if (childId === candidateParentId) return true;
  const byId = new Map(arrows.map((a) => [a.id, a]));
  const visited = new Set<string>([childId]);
  let curId: string | undefined = candidateParentId;
  while (curId) {
    if (visited.has(curId)) return true;
    visited.add(curId);
    curId = byId.get(curId)?.attachment?.parentArrowId;
  }
  return false;
}

/**
 * Synchronizes every descendant branch root `nodes[0]` cleanly onto its parent arrow's
 * `(segmentIndex, t)` evaluated point after any parent edit, drag, or curve adjustment.
 */
function syncAllBranchRoots(arrows: BoardArrow[]): BoardArrow[] {
  const byId = new Map<string, BoardArrow>(arrows.map((a) => [a.id, a]));
  const childrenByParent = new Map<string, string[]>();
  for (const a of arrows) {
    if (a.attachment) {
      const list = childrenByParent.get(a.attachment.parentArrowId) ?? [];
      list.push(a.id);
      childrenByParent.set(a.attachment.parentArrowId, list);
    }
  }
  if (childrenByParent.size === 0) return arrows;

  const queue: string[] = [];
  for (const a of arrows) {
    if (!a.attachment && childrenByParent.has(a.id)) {
      queue.push(a.id);
    }
  }

  const visited = new Set<string>();
  while (queue.length > 0) {
    const parentId = queue.shift()!;
    if (visited.has(parentId)) continue;
    visited.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) continue;

    const childIds = childrenByParent.get(parentId) ?? [];
    for (const childId of childIds) {
      const child = byId.get(childId);
      if (!child || !child.attachment || child.nodes.length < 2) continue;
      const maxSeg = Math.max(0, parent.nodes.length - 2);
      const safeSeg = clampNumber(child.attachment.segmentIndex, 0, maxSeg);
      const safeT = clampNumber(child.attachment.t, 0, 1);
      const ev = evaluateSegmentPointAndTangent(
        parent.nodes,
        parent.segments,
        safeSeg,
        safeT
      );

      const updatedChildNodes = child.nodes.map((n, idx) =>
        idx === 0 ? { ...n, x: ev.point.x, y: ev.point.y } : n
      );
      byId.set(childId, {
        ...child,
        attachment: {
          parentArrowId: parentId,
          segmentIndex: safeSeg,
          t: safeT,
        },
        nodes: updatedChildNodes,
      });
      queue.push(childId);
    }
  }

  return arrows.map((a) => byId.get(a.id) ?? a);
}

export function loadArrowsFromStorage(): {
  arrows: BoardArrow[];
  parsedOk: boolean;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { arrows: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(ARROWS_STORAGE_KEY);
    if (raw === null) {
      return { arrows: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { arrows: [], parsedOk: false };
    }

    const valid: BoardArrow[] = [];
    const seen = new Set<string>();

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || !obj.id || seen.has(obj.id)) continue;
      if (!Array.isArray(obj.nodes) || obj.nodes.length < 2) continue;

      const nodes: ArrowPathNode[] = [];
      for (const nRaw of obj.nodes) {
        if (!nRaw || typeof nRaw !== 'object') continue;
        const no = nRaw as Record<string, unknown>;
        if (
          typeof no.x !== 'number' ||
          !Number.isFinite(no.x) ||
          typeof no.y !== 'number' ||
          !Number.isFinite(no.y)
        ) {
          continue;
        }
        const parseHandle = (h: unknown) => {
          if (!h || typeof h !== 'object') return null;
          const ho = h as Record<string, unknown>;
          if (
            typeof ho.dx === 'number' &&
            Number.isFinite(ho.dx) &&
            typeof ho.dy === 'number' &&
            Number.isFinite(ho.dy)
          ) {
            return { dx: ho.dx, dy: ho.dy };
          }
          return null;
        };
        nodes.push({
          id: typeof no.id === 'string' && no.id ? no.id : makeArrowUid('node'),
          x: no.x,
          y: no.y,
          handleIn: parseHandle(no.handleIn),
          handleOut: parseHandle(no.handleOut),
        });
        if (nodes.length >= MAX_ARROW_POINTS) break;
      }
      if (nodes.length < 2) continue;

      const rawSegs = Array.isArray(obj.segments) ? obj.segments : [];
      const segments: ArrowSegmentSpec[] = [];
      for (let i = 0; i < nodes.length - 1; i++) {
        const sr = rawSegs[i] as Record<string, unknown> | undefined;
        const kind: ArrowSegmentKind =
          sr?.kind === 'curved' || sr?.kind === 'elbow' || sr?.kind === 'straight'
            ? sr.kind
            : 'straight';
        segments.push({
          id: typeof sr?.id === 'string' && sr.id ? sr.id : makeArrowUid('seg'),
          kind,
          elbowRatio:
            typeof sr?.elbowRatio === 'number' && Number.isFinite(sr.elbowRatio)
              ? clampNumber(sr.elbowRatio, 0.08, 0.92)
              : undefined,
          elbowFirstAxis:
            sr?.elbowFirstAxis === 'h' || sr?.elbowFirstAxis === 'v'
              ? sr.elbowFirstAxis
              : undefined,
        });
      }

      let attachment: ArrowBranchAttachment | null = null;
      if (obj.attachment && typeof obj.attachment === 'object') {
        const att = obj.attachment as Record<string, unknown>;
        if (
          typeof att.parentArrowId === 'string' &&
          att.parentArrowId &&
          att.parentArrowId !== obj.id &&
          typeof att.segmentIndex === 'number' &&
          Number.isFinite(att.segmentIndex) &&
          typeof att.t === 'number' &&
          Number.isFinite(att.t)
        ) {
          attachment = {
            parentArrowId: att.parentArrowId,
            segmentIndex: Math.max(0, Math.floor(att.segmentIndex)),
            t: clampNumber(att.t, 0, 1),
          };
        }
      }

      const mode: ArrowCreationMode =
        typeof obj.mode === 'string' &&
        VALID_CREATION_MODES.has(obj.mode as ArrowCreationMode)
          ? (obj.mode as ArrowCreationMode)
          : 'straight';

      const startConnection = attachment ? null : parseEndpointAttachment(obj.startConnection);
      const endConnection = parseEndpointAttachment(obj.endConnection);

      const defaultRouting: ArrowRoutingMode =
        mode === 'elbow'
          ? 'elbow'
          : mode === 'curved'
            ? 'curved'
            : mode === 'multi-point' || mode === 'freeform'
              ? 'manual'
              : startConnection || endConnection
                ? 'direct'
                : 'manual';
      const routingMode: ArrowRoutingMode =
        typeof obj.routingMode === 'string' &&
        VALID_ROUTING_MODES.has(obj.routingMode as ArrowRoutingMode)
          ? (obj.routingMode as ArrowRoutingMode)
          : defaultRouting;

      seen.add(obj.id);
      valid.push({
        id: obj.id,
        mode,
        routingMode,
        label: typeof obj.label === 'string' ? obj.label.slice(0, 48) : undefined,
        nodes,
        segments,
        attachment,
        startConnection,
        endConnection,
        color:
          (typeof obj.color === 'string' && normalizeHexColor(obj.color)) ||
          DEFAULT_ARROW_COLOR,
        strokeWidth:
          typeof obj.strokeWidth === 'number' && Number.isFinite(obj.strokeWidth)
            ? clampNumber(obj.strokeWidth, MIN_ARROW_STROKE_WIDTH, MAX_ARROW_STROKE_WIDTH)
            : DEFAULT_ARROW_STROKE_WIDTH,
        opacity:
          typeof obj.opacity === 'number' && Number.isFinite(obj.opacity)
            ? clampNumber(obj.opacity, 0.1, 1)
            : 1,
        dashStyle:
          obj.dashStyle === 'dashed' || obj.dashStyle === 'dotted' || obj.dashStyle === 'solid'
            ? obj.dashStyle
            : 'solid',
        lineCap:
          obj.lineCap === 'butt' || obj.lineCap === 'square' || obj.lineCap === 'round'
            ? obj.lineCap
            : 'round',
        lineJoin:
          obj.lineJoin === 'round' || obj.lineJoin === 'bevel' || obj.lineJoin === 'miter'
            ? obj.lineJoin
            : 'miter',
        startHead:
          typeof obj.startHead === 'string' &&
          VALID_HEAD_STYLES.has(obj.startHead as ArrowheadStyle)
            ? (obj.startHead as ArrowheadStyle)
            : 'none',
        endHead:
          typeof obj.endHead === 'string' &&
          VALID_HEAD_STYLES.has(obj.endHead as ArrowheadStyle)
            ? (obj.endHead as ArrowheadStyle)
            : 'triangle',
        intermediateHead:
          typeof obj.intermediateHead === 'string' &&
          VALID_HEAD_STYLES.has(obj.intermediateHead as ArrowheadStyle)
            ? (obj.intermediateHead as ArrowheadStyle)
            : 'none',
        arrowheadSize:
          typeof obj.arrowheadSize === 'number' && Number.isFinite(obj.arrowheadSize)
            ? clampNumber(obj.arrowheadSize, MIN_ARROWHEAD_SIZE, MAX_ARROWHEAD_SIZE)
            : DEFAULT_ARROWHEAD_SIZE,
        locked: typeof obj.locked === 'boolean' ? obj.locked : false,
        zIndex:
          typeof obj.zIndex === 'number' && Number.isFinite(obj.zIndex)
            ? Math.max(1, Math.round(obj.zIndex))
            : valid.length + 1,
        createdAt:
          typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
            ? obj.createdAt
            : Date.now(),
      });
      if (valid.length >= MAX_BOARD_ARROWS) break;
    }

    // Clear broken parent references or cycles cleanly
    const validIds = new Set(valid.map((a) => a.id));
    const cleaned = valid.map((a) => {
      if (
        a.attachment &&
        (!validIds.has(a.attachment.parentArrowId) ||
          wouldCreateBranchCycle(valid, a.id, a.attachment.parentArrowId))
      ) {
        return { ...a, attachment: null };
      }
      return a;
    });

    const synced = syncAllBranchRoots(cleaned);
    syncZOrderWatermark(synced);
    return { arrows: synced, parsedOk: true };
  } catch {
    return { arrows: [], parsedOk: false };
  }
}

function saveArrowsToStorage(arrows: ReadonlyArray<BoardArrow>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(ARROWS_STORAGE_KEY, JSON.stringify(arrows));
  } catch {
    return false;
  }
}

export function loadSnapPrefsFromStorage(): {
  snapEnabled: boolean;
  snapRadius: number;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { snapEnabled: true, snapRadius: DEFAULT_CONNECTOR_SNAP_RADIUS };
    }
    const raw = readCaseStorageItem(ARROW_SNAP_PREFS_STORAGE_KEY);
    if (!raw) {
      return { snapEnabled: true, snapRadius: DEFAULT_CONNECTOR_SNAP_RADIUS };
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      snapEnabled: typeof parsed.snapEnabled === 'boolean' ? parsed.snapEnabled : true,
      snapRadius:
        typeof parsed.snapRadius === 'number' && Number.isFinite(parsed.snapRadius)
          ? clampNumber(
              parsed.snapRadius,
              MIN_CONNECTOR_SNAP_RADIUS,
              MAX_CONNECTOR_SNAP_RADIUS
            )
          : DEFAULT_CONNECTOR_SNAP_RADIUS,
    };
  } catch {
    return { snapEnabled: true, snapRadius: DEFAULT_CONNECTOR_SNAP_RADIUS };
  }
}

function saveSnapPrefsToStorage(snapEnabled: boolean, snapRadius: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    writeCaseStorageItem(
      ARROW_SNAP_PREFS_STORAGE_KEY,
      JSON.stringify({ snapEnabled, snapRadius })
    );
  } catch {
    // Ignore localStorage quota failures for lightweight snap preferences
  }
}

/**
 * Re-evaluates connected endpoint positions & routing from live board objects
 * without polling in any render loop.
 */
function resolveArrowWithConnections(
  arrow: BoardArrow,
  forceReroute = false
): BoardArrow {
  if (arrow.nodes.length < 2) return arrow;
  ensureDefaultConnectorAdaptersRegistered();

  const rawStartConn = arrow.attachment ? null : arrow.startConnection;
  const rawEndConn = arrow.endConnection;

  const startTarget: ConnectorTargetBounds | null = rawStartConn
    ? getConnectorTargetBounds(rawStartConn.targetKind, rawStartConn.targetId)
    : null;
  const endTarget: ConnectorTargetBounds | null = rawEndConn
    ? getConnectorTargetBounds(rawEndConn.targetKind, rawEndConn.targetId)
    : null;

  let startAnchor: ConnectorAnchorPoint | null = null;
  let nextStartConn = rawStartConn;
  if (rawStartConn && startTarget) {
    startAnchor = resolveTargetAnchorPoint(
      startTarget,
      rawStartConn.anchorId,
      rawStartConn.localOffsetX,
      rawStartConn.localOffsetY,
      rawStartConn.boundaryT
    );
    nextStartConn = buildEndpointAttachment(startTarget, startAnchor);
  }

  let endAnchor: ConnectorAnchorPoint | null = null;
  let nextEndConn = rawEndConn;
  if (rawEndConn && endTarget) {
    endAnchor = resolveTargetAnchorPoint(
      endTarget,
      rawEndConn.anchorId,
      rawEndConn.localOffsetX,
      rawEndConn.localOffsetY,
      rawEndConn.boundaryT
    );
    nextEndConn = buildEndpointAttachment(endTarget, endAnchor);
  }

  const updateStartCoord = Boolean(startAnchor);
  const updateEndCoord = Boolean(endAnchor);

  if (!updateStartCoord && !updateEndCoord && !forceReroute) {
    if (
      endpointAttachmentsEqual(arrow.startConnection, nextStartConn) &&
      endpointAttachmentsEqual(arrow.endConnection, nextEndConn)
    ) {
      return arrow;
    }
    return {
      ...arrow,
      startConnection: nextStartConn,
      endConnection: nextEndConn,
    };
  }

  const startPoint = startAnchor
    ? { x: startAnchor.x, y: startAnchor.y }
    : { x: arrow.nodes[0].x, y: arrow.nodes[0].y };
  const lastIdx = arrow.nodes.length - 1;
  const endPoint = endAnchor
    ? { x: endAnchor.x, y: endAnchor.y }
    : { x: arrow.nodes[lastIdx].x, y: arrow.nodes[lastIdx].y };

  // Preserve 2-node interactive elbow geometry when unconnected in elbow mode
  if (
    arrow.routingMode === 'elbow' &&
    !startTarget &&
    !endTarget &&
    !forceReroute
  ) {
    return arrow;
  }

  const routed = routeConnectedArrowPath({
    routingMode: arrow.routingMode,
    existingNodes: arrow.nodes,
    existingSegments: arrow.segments,
    startPoint,
    endPoint,
    startAnchor,
    endAnchor,
    startTarget,
    endTarget,
    updateStartCoord,
    updateEndCoord,
  });

  return {
    ...arrow,
    nodes: routed.nodes,
    segments: routed.segments,
    startConnection: nextStartConn,
    endConnection: nextEndConn,
  };
}

export type ArrowStyleUpdatePatch = Partial<
  Pick<
    BoardArrow,
    | 'color'
    | 'strokeWidth'
    | 'opacity'
    | 'dashStyle'
    | 'lineCap'
    | 'lineJoin'
    | 'startHead'
    | 'endHead'
    | 'intermediateHead'
    | 'arrowheadSize'
    | 'locked'
    | 'label'
  >
> & {
  rotationDeltaRad?: number;
};

export interface CreateArrowParams {
  mode: ArrowCreationMode;
  routingMode?: ArrowRoutingMode;
  nodes: ArrowPathNode[];
  segments?: ArrowSegmentSpec[];
  attachment?: ArrowBranchAttachment | null;
  startConnection?: ArrowEndpointAttachment | null;
  endConnection?: ArrowEndpointAttachment | null;
  bounds: BoardBounds;
  color?: string;
  strokeWidth?: number;
  opacity?: number;
  dashStyle?: ArrowDashStyle;
  lineCap?: ArrowLineCap;
  lineJoin?: ArrowLineJoin;
  startHead?: ArrowheadStyle;
  endHead?: ArrowheadStyle;
  intermediateHead?: ArrowheadStyle;
  arrowheadSize?: number;
}

export type ArrowNodeEditKind = 'node' | 'handleIn' | 'handleOut' | 'elbow';

interface ArrowsStoreState {
  arrows: BoardArrow[];
  past: BoardArrow[][];
  future: BoardArrow[][];
  metadataParsedOk: boolean;

  snapEnabled: boolean;
  snapRadius: number;

  isArrowsPopoverOpen: boolean;
  activeCreationMode: ArrowCreationMode | null;
  interactionMode: ArrowInteractionMode;
  selectedArrowId: string | null;
  selectedNodeIndex: number | null;
  selectedSegmentIndex: number | null;

  draggingArrowId: string | null;
  editingNodeRef: {
    arrowId: string;
    nodeIndex: number;
    kind: ArrowNodeEditKind;
  } | null;
  gestureBeforeSnapshot: BoardArrow[] | null;
  isCreatingOnCanvas: boolean;
  statusMessage: string | null;

  setArrowsPopoverOpen: (open: boolean) => void;
  toggleArrowsPopover: () => void;
  setActiveCreationMode: (mode: ArrowCreationMode | null) => void;
  setInteractionMode: (mode: ArrowInteractionMode) => void;
  setCreatingOnCanvas: (creating: boolean) => void;
  cancelActiveTool: () => void;
  clearStatusMessage: () => void;

  setSnapEnabled: (enabled: boolean) => void;
  setSnapRadius: (radius: number) => void;
  setRoutingMode: (arrowId: string, mode: ArrowRoutingMode) => boolean;
  connectArrowEndpoint: (
    arrowId: string,
    endpoint: 'start' | 'end',
    targetKind: ConnectorTargetKind,
    targetId: string,
    anchorId: ConnectorAnchorId,
    options?: {
      localOffsetX?: number;
      localOffsetY?: number;
      boundaryT?: number;
    }
  ) => boolean;
  detachArrowEndpoint: (arrowId: string, endpoint: 'start' | 'end') => boolean;
  syncArrowsForTarget: (targetKind: ConnectorTargetKind, targetId: string) => void;
  detachArrowsForDeletedTarget: (
    targetKind: ConnectorTargetKind,
    targetId: string
  ) => void;
  reconcileMissingConnections: () => void;

  selectArrow: (id: string | null, nodeIndex?: number | null) => void;
  clearArrowSelection: () => void;
  setSelectedNodeIndex: (nodeIndex: number | null) => void;
  setSelectedSegmentIndex: (segmentIndex: number | null) => void;

  createArrowFromPoints: (params: CreateArrowParams) => BoardArrow | null;
  createSimpleArrow: (
    mode: ArrowCreationMode,
    startPt: Vec2,
    endPt: Vec2,
    bounds: BoardBounds,
    options?: {
      startConnection?: ArrowEndpointAttachment | null;
      endConnection?: ArrowEndpointAttachment | null;
      routingMode?: ArrowRoutingMode;
    }
  ) => BoardArrow | null;
  createBranchArrow: (
    parentArrowId: string,
    clickPoint: Vec2,
    endPoint: Vec2,
    bounds: BoardBounds,
    options?: {
      endConnection?: ArrowEndpointAttachment | null;
      routingMode?: ArrowRoutingMode;
    }
  ) => BoardArrow | null;
  createFreeformArrow: (
    rawPoints: ReadonlyArray<Vec2>,
    bounds: BoardBounds
  ) => BoardArrow | null;

  insertPointAt: (arrowId: string, segmentIndex: number, t: number) => string | null;
  appendPointToArrow: (
    arrowId: string,
    x: number,
    y: number,
    bounds: BoardBounds,
    segmentKind?: ArrowSegmentKind
  ) => string | null;
  removePoint: (arrowId: string, nodeIndex: number) => boolean;
  convertSegmentKind: (
    arrowId: string,
    segmentIndex: number,
    kind: ArrowSegmentKind
  ) => boolean;
  convertAllSegmentsKind: (arrowId: string, kind: ArrowSegmentKind) => boolean;
  reverseDirection: (arrowId: string) => boolean;

  startArrowDrag: (id: string) => void;
  moveArrowBy: (id: string, totalDx: number, totalDy: number, bounds: BoardBounds) => void;
  endArrowDrag: () => void;

  startNodeEdit: (arrowId: string, nodeIndex: number, kind: ArrowNodeEditKind) => void;
  moveNodeOrHandle: (
    arrowId: string,
    nodeIndex: number,
    kind: ArrowNodeEditKind,
    worldX: number,
    worldY: number,
    bounds: BoardBounds,
    snapOverride?: ArrowEndpointAttachment | null
  ) => void;
  endNodeEdit: () => void;

  nudgeSelectedArrow: (dx: number, dy: number, bounds: BoardBounds) => void;
  updateArrowStyle: (id: string, patch: ArrowStyleUpdatePatch) => void;
  toggleArrowLock: (id: string) => void;
  duplicateArrow: (id: string, bounds: BoardBounds) => BoardArrow | null;
  deleteArrow: (id: string) => boolean;

  undo: () => boolean;
  redo: () => boolean;
  renormalizeZIndices: (idMap: Map<string, number>) => boolean;
  applyArrowsBatch: (
    arrows: ReadonlyArray<BoardArrow>,
    options?: { persist?: boolean; syncBranches?: boolean }
  ) => boolean;
  hydrateFromStorage: () => void;
}

const initialLoaded = loadArrowsFromStorage();
const initialSnapPrefs = loadSnapPrefsFromStorage();

export const useArrowsStore = create<ArrowsStoreState>((set, get) => ({
  arrows: initialLoaded.arrows,
  past: [],
  future: [],
  metadataParsedOk: initialLoaded.parsedOk,

  snapEnabled: initialSnapPrefs.snapEnabled,
  snapRadius: initialSnapPrefs.snapRadius,

  isArrowsPopoverOpen: false,
  activeCreationMode: null,
  interactionMode: 'select',
  selectedArrowId: null,
  selectedNodeIndex: null,
  selectedSegmentIndex: null,

  draggingArrowId: null,
  editingNodeRef: null,
  gestureBeforeSnapshot: null,
  isCreatingOnCanvas: false,
  statusMessage: null,

  setArrowsPopoverOpen: (open) => {
    set({ isArrowsPopoverOpen: open });
  },

  toggleArrowsPopover: () => {
    set((s) => ({ isArrowsPopoverOpen: !s.isArrowsPopoverOpen }));
  },

  setActiveCreationMode: (mode) => {
    if (mode === null) {
      set({
        activeCreationMode: null,
        interactionMode: 'select',
        isCreatingOnCanvas: false,
      });
      return;
    }
    set({
      activeCreationMode: mode,
      interactionMode: mode === 'branch' ? 'add-branch' : 'create',
      isArrowsPopoverOpen: false,
      isCreatingOnCanvas: false,
    });
  },

  setInteractionMode: (mode) => {
    set((s) => ({
      interactionMode: mode,
      activeCreationMode: mode === 'create' ? s.activeCreationMode ?? 'straight' : null,
      isCreatingOnCanvas: false,
    }));
  },

  setCreatingOnCanvas: (creating) => {
    set({ isCreatingOnCanvas: creating });
  },

  cancelActiveTool: () => {
    set({
      activeCreationMode: null,
      interactionMode: 'select',
      isArrowsPopoverOpen: false,
      isCreatingOnCanvas: false,
    });
  },

  clearStatusMessage: () => {
    set({ statusMessage: null });
  },

  setSnapEnabled: (enabled) => {
    const snapRadius = get().snapRadius;
    saveSnapPrefsToStorage(enabled, snapRadius);
    set({ snapEnabled: enabled });
  },

  setSnapRadius: (radius) => {
    const clamped = clampNumber(
      radius,
      MIN_CONNECTOR_SNAP_RADIUS,
      MAX_CONNECTOR_SNAP_RADIUS
    );
    saveSnapPrefsToStorage(get().snapEnabled, clamped);
    set({ snapRadius: clamped });
  },

  setRoutingMode: (arrowId, nextRouting) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return false;
    if (target.routingMode === nextRouting && (nextRouting === 'manual' || Boolean(target.startConnection || target.endConnection))) {
      return false;
    }

    const prevSnapshot = cloneArrows(arrows);
    let updated: BoardArrow = { ...target, routingMode: nextRouting };

    if (
      nextRouting === 'elbow' &&
      !updated.startConnection &&
      !updated.endConnection &&
      updated.nodes.length === 2
    ) {
      const a = updated.nodes[0];
      const b = updated.nodes[1];
      updated = {
        ...updated,
        segments: [
          {
            id: updated.segments[0]?.id ?? makeArrowUid('seg'),
            kind: 'elbow',
            elbowRatio: 0.5,
            elbowFirstAxis:
              Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'h' : 'v',
          },
        ],
      };
    } else if (nextRouting !== 'manual') {
      updated = resolveArrowWithConnections(updated, true);
    }

    const nextArrows = syncAllBranchRoots(
      arrows.map((a) => (a.id === arrowId ? updated : a))
    );
    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
    return true;
  },

  connectArrowEndpoint: (
    arrowId,
    endpoint,
    targetKind,
    targetId,
    anchorId,
    options
  ) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return false;
    if (endpoint === 'start' && target.attachment) return false;

    ensureDefaultConnectorAdaptersRegistered();
    const targetBounds = getConnectorTargetBounds(targetKind, targetId);
    if (!targetBounds) return false;

    const anchor =
      anchorId === 'boundary' && options?.boundaryT !== undefined
        ? resolveBoundaryPointAtPerimeterT(targetBounds, options.boundaryT)
        : resolveTargetAnchorPoint(
            targetBounds,
            anchorId,
            options?.localOffsetX,
            options?.localOffsetY,
            options?.boundaryT
          );
    const attachmentObj = buildEndpointAttachment(targetBounds, anchor);

    const prevSnapshot = cloneArrows(arrows);
    const nextNodes = target.nodes.map(cloneNode);
    if (endpoint === 'start') {
      nextNodes[0] = { ...nextNodes[0], x: anchor.x, y: anchor.y };
    } else {
      const last = nextNodes.length - 1;
      nextNodes[last] = { ...nextNodes[last], x: anchor.x, y: anchor.y };
    }

    let updated: BoardArrow = {
      ...target,
      nodes: nextNodes,
      startConnection:
        endpoint === 'start' ? attachmentObj : target.startConnection,
      endConnection: endpoint === 'end' ? attachmentObj : target.endConnection,
    };

    if (updated.routingMode !== 'manual') {
      updated = resolveArrowWithConnections(updated, true);
    }

    const nextArrows = syncAllBranchRoots(
      arrows.map((a) => (a.id === arrowId ? updated : a))
    );
    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
    return true;
  },

  detachArrowEndpoint: (arrowId, endpoint) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return false;
    if (endpoint === 'start' && !target.startConnection) return false;
    if (endpoint === 'end' && !target.endConnection) return false;

    const prevSnapshot = cloneArrows(arrows);
    const nextArrows = arrows.map((a) =>
      a.id === arrowId
        ? {
            ...a,
            startConnection: endpoint === 'start' ? null : a.startConnection,
            endConnection: endpoint === 'end' ? null : a.endConnection,
          }
        : a
    );
    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
    return true;
  },

  syncArrowsForTarget: (targetKind, targetId) => {
    const { arrows } = get();
    let anyMatch = false;
    const mapped = arrows.map((a) => {
      const matchesStart =
        !a.attachment &&
        a.startConnection?.targetKind === targetKind &&
        a.startConnection?.targetId === targetId;
      const matchesEnd =
        a.endConnection?.targetKind === targetKind &&
        a.endConnection?.targetId === targetId;
      if (!matchesStart && !matchesEnd) return a;
      anyMatch = true;
      return resolveArrowWithConnections(a, false);
    });
    if (!anyMatch) return;

    const synced = syncAllBranchRoots(mapped);
    if (arrowsEqual(arrows, synced)) return;
    saveArrowsToStorage(synced);
    set({ arrows: synced });
  },

  detachArrowsForDeletedTarget: (targetKind, targetId) => {
    const { arrows } = get();
    let anyMatch = false;
    const updated = arrows.map((a) => {
      const matchesStart =
        a.startConnection?.targetKind === targetKind &&
        a.startConnection?.targetId === targetId;
      const matchesEnd =
        a.endConnection?.targetKind === targetKind &&
        a.endConnection?.targetId === targetId;
      if (!matchesStart && !matchesEnd) return a;
      anyMatch = true;

      const nextNodes = a.nodes.map(cloneNode);
      if (matchesStart && a.startConnection) {
        nextNodes[0].x = a.startConnection.lastValidX;
        nextNodes[0].y = a.startConnection.lastValidY;
      }
      if (matchesEnd && a.endConnection) {
        const last = nextNodes.length - 1;
        nextNodes[last].x = a.endConnection.lastValidX;
        nextNodes[last].y = a.endConnection.lastValidY;
      }
      return {
        ...a,
        nodes: nextNodes,
        startConnection: matchesStart ? null : a.startConnection,
        endConnection: matchesEnd ? null : a.endConnection,
      };
    });
    if (!anyMatch) return;

    const synced = syncAllBranchRoots(updated);
    saveArrowsToStorage(synced);
    set({ arrows: synced });
  },

  reconcileMissingConnections: () => {
    ensureDefaultConnectorAdaptersRegistered();
    const { arrows } = get();
    const targets = listAllConnectorTargets();
    const existingKeys = new Set(targets.map((t) => `${t.kind}:${t.id}`));

    let changed = false;
    const reconciled = arrows.map((a) => {
      let nextStart = a.startConnection;
      let nextEnd = a.endConnection;
      const nextNodes = a.nodes.map(cloneNode);

      if (nextStart && !existingKeys.has(`${nextStart.targetKind}:${nextStart.targetId}`)) {
        nextNodes[0].x = nextStart.lastValidX;
        nextNodes[0].y = nextStart.lastValidY;
        nextStart = null;
        changed = true;
      }
      if (nextEnd && !existingKeys.has(`${nextEnd.targetKind}:${nextEnd.targetId}`)) {
        const last = nextNodes.length - 1;
        nextNodes[last].x = nextEnd.lastValidX;
        nextNodes[last].y = nextEnd.lastValidY;
        nextEnd = null;
        changed = true;
      }

      const base: BoardArrow =
        nextStart !== a.startConnection || nextEnd !== a.endConnection
          ? {
              ...a,
              nodes: nextNodes,
              startConnection: nextStart,
              endConnection: nextEnd,
            }
          : a;

      if (base.startConnection || base.endConnection) {
        return resolveArrowWithConnections(base, false);
      }
      return base;
    });

    const synced = syncAllBranchRoots(reconciled);
    if (!changed && arrowsEqual(arrows, synced)) return;
    saveArrowsToStorage(synced);
    set({ arrows: synced });
  },

  selectArrow: (id, nodeIndex = null) => {
    if (!id) {
      set({
        selectedArrowId: null,
        selectedNodeIndex: null,
        selectedSegmentIndex: null,
      });
      return;
    }
    const { arrows } = get();
    const target = arrows.find((a) => a.id === id);
    if (!target) return;

    if (!RAISE_ON_INTERACT) {
      set({
        selectedArrowId: id,
        selectedNodeIndex: nodeIndex,
        selectedSegmentIndex: 0,
      });
      return;
    }

    const topZ = allocateTopLayerZ(arrows);
    const nextArrows = arrows.map((a) =>
      a.id === id ? { ...a, zIndex: topZ } : a
    );
    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      selectedArrowId: id,
      selectedNodeIndex: nodeIndex,
      selectedSegmentIndex: 0,
    });
  },

  clearArrowSelection: () => {
    set((s) => ({
      selectedArrowId: null,
      selectedNodeIndex: null,
      selectedSegmentIndex: null,
      interactionMode:
        s.interactionMode === 'edit-path' ||
        s.interactionMode === 'add-point' ||
        s.interactionMode === 'delete-point'
          ? 'select'
          : s.interactionMode,
    }));
  },

  setSelectedNodeIndex: (nodeIndex) => {
    set({ selectedNodeIndex: nodeIndex });
  },

  setSelectedSegmentIndex: (segmentIndex) => {
    set({ selectedSegmentIndex: segmentIndex });
  },

  createArrowFromPoints: (params) => {
    const s = get();
    if (s.arrows.length >= MAX_BOARD_ARROWS) {
      set({ statusMessage: `Arrow limit reached (${MAX_BOARD_ARROWS} maximum).` });
      return null;
    }
    if (params.nodes.length < 2) return null;

    const clampedNodes = params.nodes.slice(0, MAX_ARROW_POINTS).map((n) => {
      const c = clampArrowPointToBoard(n.x, n.y, params.bounds);
      return {
        ...cloneNode(n),
        id: n.id || makeArrowUid('node'),
        x: c.x,
        y: c.y,
      };
    });

    const defaultSegKind: ArrowSegmentKind =
      params.mode === 'curved' || params.mode === 'freeform'
        ? 'curved'
        : params.mode === 'elbow'
          ? 'elbow'
          : 'straight';

    const segs: ArrowSegmentSpec[] = [];
    for (let i = 0; i < clampedNodes.length - 1; i++) {
      const provided = params.segments?.[i];
      segs.push(
        provided
          ? { ...provided, id: provided.id || makeArrowUid('seg') }
          : { id: makeArrowUid('seg'), kind: defaultSegKind }
      );
    }

    const startHead: ArrowheadStyle =
      params.startHead ?? (params.mode === 'double' ? 'triangle' : 'none');
    const endHead: ArrowheadStyle = params.endHead ?? 'triangle';

    let attachment: ArrowBranchAttachment | null = null;
    if (params.attachment) {
      const parent = s.arrows.find((a) => a.id === params.attachment!.parentArrowId);
      if (parent) {
        const safeSeg = clampNumber(
          params.attachment.segmentIndex,
          0,
          Math.max(0, parent.nodes.length - 2)
        );
        const safeT = clampNumber(params.attachment.t, 0, 1);
        const ev = evaluateSegmentPointAndTangent(
          parent.nodes,
          parent.segments,
          safeSeg,
          safeT
        );
        clampedNodes[0].x = ev.point.x;
        clampedNodes[0].y = ev.point.y;
        attachment = {
          parentArrowId: parent.id,
          segmentIndex: safeSeg,
          t: safeT,
        };
      }
    }

    // Place branch arrows directly above parent when attached so branches never draw behind their parent shaft
    const zIndex = attachment
      ? allocateDuplicateLayerZ('arrow', attachment.parentArrowId, s.arrows)
      : allocateTopLayerZ(s.arrows);

    const startConnection = attachment
      ? null
      : cloneEndpointAttachment(params.startConnection);
    const endConnection = cloneEndpointAttachment(params.endConnection);
    const routingMode: ArrowRoutingMode =
      params.routingMode ??
      (params.mode === 'elbow'
        ? 'elbow'
        : params.mode === 'curved'
          ? 'curved'
          : params.mode === 'multi-point' || params.mode === 'freeform'
            ? 'manual'
            : startConnection || endConnection
              ? 'direct'
              : 'manual');

    const baseCreated: BoardArrow = {
      id: makeArrowUid('arrow'),
      mode: params.mode,
      routingMode,
      nodes: clampedNodes,
      segments: segs,
      attachment,
      startConnection,
      endConnection,
      color: (params.color && normalizeHexColor(params.color)) || DEFAULT_ARROW_COLOR,
      strokeWidth: clampNumber(
        params.strokeWidth ?? DEFAULT_ARROW_STROKE_WIDTH,
        MIN_ARROW_STROKE_WIDTH,
        MAX_ARROW_STROKE_WIDTH
      ),
      opacity: clampNumber(params.opacity ?? 1, 0.1, 1),
      dashStyle: params.dashStyle ?? 'solid',
      lineCap: params.lineCap ?? 'round',
      lineJoin: params.lineJoin ?? 'miter',
      startHead,
      endHead,
      intermediateHead: params.intermediateHead ?? 'none',
      arrowheadSize: clampNumber(
        params.arrowheadSize ?? DEFAULT_ARROWHEAD_SIZE,
        MIN_ARROWHEAD_SIZE,
        MAX_ARROWHEAD_SIZE
      ),
      locked: false,
      zIndex,
      createdAt: Date.now(),
    };

    const created =
      baseCreated.startConnection || baseCreated.endConnection
        ? resolveArrowWithConnections(baseCreated, true)
        : baseCreated;

    const prevSnapshot = cloneArrows(s.arrows);
    const nextArrows = syncAllBranchRoots([...s.arrows, created]);
    if (!saveArrowsToStorage(nextArrows)) {
      set({ statusMessage: 'Could not save arrow: browser storage is full.' });
      return null;
    }

    clearOtherLayerSelections('arrow');
    set({
      arrows: nextArrows,
      past: [...s.past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
      selectedArrowId: created.id,
      selectedNodeIndex: null,
      selectedSegmentIndex: 0,
      statusMessage: null,
    });
    return created;
  },

  createSimpleArrow: (mode, startPt, endPt, bounds, options) => {
    const a = clampArrowPointToBoard(startPt.x, startPt.y, bounds);
    let b = clampArrowPointToBoard(endPt.x, endPt.y, bounds);
    if (
      !options?.startConnection &&
      !options?.endConnection &&
      Math.hypot(b.x - a.x, b.y - a.y) < 0.25
    ) {
      b = clampArrowPointToBoard(a.x + 1.8, a.y, bounds);
    }

    if (mode === 'curved') {
      const { handleOut, handleIn } = computeDefaultCurvedHandles(a, b, 1);
      return get().createArrowFromPoints({
        mode: 'curved',
        routingMode: options?.routingMode ?? 'curved',
        nodes: [
          { id: makeArrowUid('node'), x: a.x, y: a.y, handleIn: null, handleOut },
          { id: makeArrowUid('node'), x: b.x, y: b.y, handleIn, handleOut: null },
        ],
        segments: [{ id: makeArrowUid('seg'), kind: 'curved' }],
        startConnection: options?.startConnection,
        endConnection: options?.endConnection,
        bounds,
      });
    }

    if (mode === 'elbow') {
      return get().createArrowFromPoints({
        mode: 'elbow',
        routingMode: options?.routingMode ?? 'elbow',
        nodes: [
          { id: makeArrowUid('node'), x: a.x, y: a.y },
          { id: makeArrowUid('node'), x: b.x, y: b.y },
        ],
        segments: [
          {
            id: makeArrowUid('seg'),
            kind: 'elbow',
            elbowRatio: 0.5,
            elbowFirstAxis: Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'h' : 'v',
          },
        ],
        startConnection: options?.startConnection,
        endConnection: options?.endConnection,
        bounds,
      });
    }

    return get().createArrowFromPoints({
      mode,
      routingMode:
        options?.routingMode ??
        (options?.startConnection || options?.endConnection ? 'direct' : 'manual'),
      nodes: [
        { id: makeArrowUid('node'), x: a.x, y: a.y },
        { id: makeArrowUid('node'), x: b.x, y: b.y },
      ],
      segments: [{ id: makeArrowUid('seg'), kind: 'straight' }],
      startHead: mode === 'double' ? 'triangle' : 'none',
      endHead: 'triangle',
      startConnection: options?.startConnection,
      endConnection: options?.endConnection,
      bounds,
    });
  },

  createBranchArrow: (parentArrowId, clickPoint, endPoint, bounds, options) => {
    const s = get();
    const parent = s.arrows.find((a) => a.id === parentArrowId);
    if (!parent) return null;

    const hit = findClosestPointOnArrow(parent, clickPoint.x, clickPoint.y);
    if (!hit) return null;

    let tip = clampArrowPointToBoard(endPoint.x, endPoint.y, bounds);
    if (
      !options?.endConnection &&
      Math.hypot(tip.x - hit.point.x, tip.y - hit.point.y) < 0.28
    ) {
      tip = clampArrowPointToBoard(hit.point.x + 1.2, hit.point.y + 1.0, bounds);
    }

    return s.createArrowFromPoints({
      mode: 'branch',
      routingMode:
        options?.routingMode ?? (options?.endConnection ? 'direct' : 'manual'),
      nodes: [
        { id: makeArrowUid('node'), x: hit.point.x, y: hit.point.y },
        { id: makeArrowUid('node'), x: tip.x, y: tip.y },
      ],
      segments: [{ id: makeArrowUid('seg'), kind: 'straight' }],
      attachment: {
        parentArrowId: parent.id,
        segmentIndex: hit.segmentIndex,
        t: hit.t,
      },
      endConnection: options?.endConnection,
      startHead: 'none',
      endHead: 'triangle',
      color: parent.color,
      strokeWidth: parent.strokeWidth,
      bounds,
    });
  },

  createFreeformArrow: (rawPoints, bounds) => {
    const clampedPts = rawPoints.map((p) => clampArrowPointToBoard(p.x, p.y, bounds));
    const { nodes, segments } = simplifyFreeformToArrowPath(clampedPts);
    return get().createArrowFromPoints({
      mode: 'freeform',
      nodes,
      segments,
      startHead: 'none',
      endHead: 'triangle',
      bounds,
    });
  },

  insertPointAt: (arrowId, segmentIndex, t) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return null;
    if (target.nodes.length >= MAX_ARROW_POINTS) {
      set({ statusMessage: `Maximum ${MAX_ARROW_POINTS} path points reached.` });
      return null;
    }

    const res = insertPointIntoArrowPath(
      target.nodes,
      target.segments,
      segmentIndex,
      t
    );
    const prevSnapshot = cloneArrows(arrows);

    const updatedList = arrows.map((a) => {
      if (a.id === arrowId) {
        return {
          ...a,
          nodes: res.nodes,
          segments: res.segments,
        };
      }
      if (a.attachment?.parentArrowId === arrowId) {
        return {
          ...a,
          attachment: remapAttachmentOnParentInsert(
            a.attachment,
            res.splitSegIndex,
            res.splitT
          ),
        };
      }
      return a;
    });

    const synced = syncAllBranchRoots(updatedList);
    saveArrowsToStorage(synced);
    set({
      arrows: synced,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
      selectedNodeIndex: res.splitSegIndex + 1,
      statusMessage: null,
    });
    return res.insertedNodeId;
  },

  appendPointToArrow: (arrowId, x, y, bounds, segmentKind) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return null;
    if (target.nodes.length >= MAX_ARROW_POINTS) {
      set({ statusMessage: `Maximum ${MAX_ARROW_POINTS} path points reached.` });
      return null;
    }

    const clamped = clampArrowPointToBoard(x, y, bounds);
    const lastSegKind =
      segmentKind ?? target.segments[target.segments.length - 1]?.kind ?? 'straight';
    const newNodeId = makeArrowUid('node');
    const prevLast = target.nodes[target.nodes.length - 1];

    const nextNodes = target.nodes.map(cloneNode);
    let addedNode: ArrowPathNode = { id: newNodeId, x: clamped.x, y: clamped.y };
    if (lastSegKind === 'curved') {
      const { handleOut, handleIn } = computeDefaultCurvedHandles(prevLast, clamped, 1);
      if (!nextNodes[nextNodes.length - 1].handleOut) {
        nextNodes[nextNodes.length - 1].handleOut = handleOut;
      }
      addedNode.handleIn = handleIn;
    }
    nextNodes.push(addedNode);

    const nextSegments = [
      ...target.segments,
      { id: makeArrowUid('seg'), kind: lastSegKind },
    ];

    const prevSnapshot = cloneArrows(arrows);
    const nextArrows = syncAllBranchRoots(
      arrows.map((a) =>
        a.id === arrowId
          ? { ...a, nodes: nextNodes, segments: nextSegments, endConnection: null }
          : a
      )
    );
    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
      selectedNodeIndex: nextNodes.length - 1,
    });
    return newNodeId;
  },

  removePoint: (arrowId, nodeIndex) => {
    const { arrows, past, selectedNodeIndex } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return false;
    if (target.nodes.length <= 2) {
      set({ statusMessage: 'An arrow requires at least 2 path points.' });
      return false;
    }
    // Keep branch root pinned cleanly
    if (target.attachment && nodeIndex === 0) {
      set({ statusMessage: 'Cannot remove the root attachment point of a branch.' });
      return false;
    }

    const removed = removePointFromArrowPath(target.nodes, target.segments, nodeIndex);
    if (!removed) return false;

    const prevSnapshot = cloneArrows(arrows);
    const updatedTarget: BoardArrow = {
      ...target,
      nodes: removed.nodes,
      segments: removed.segments,
    };

    const nextArrows = arrows.map((a) => {
      if (a.id === arrowId) return updatedTarget;
      if (a.attachment?.parentArrowId === arrowId) {
        return {
          ...a,
          attachment: remapAttachmentOnParentDelete(
            a.attachment,
            nodeIndex,
            { x: a.nodes[0].x, y: a.nodes[0].y },
            updatedTarget
          ),
        };
      }
      return a;
    });

    const synced = syncAllBranchRoots(nextArrows);
    saveArrowsToStorage(synced);
    set({
      arrows: synced,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
      selectedNodeIndex:
        selectedNodeIndex !== null && selectedNodeIndex >= removed.nodes.length
          ? removed.nodes.length - 1
          : selectedNodeIndex,
      statusMessage: null,
    });
    return true;
  },

  convertSegmentKind: (arrowId, segmentIndex, nextKind) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return false;
    if (segmentIndex < 0 || segmentIndex >= target.segments.length) return false;

    const prevSnapshot = cloneArrows(arrows);
    const nextNodes = target.nodes.map(cloneNode);
    const nextSegs = target.segments.map((s) => ({ ...s }));
    const a = nextNodes[segmentIndex];
    const b = nextNodes[segmentIndex + 1];

    if (nextKind === 'curved' && (!a.handleOut || !b.handleIn)) {
      const handles = computeDefaultCurvedHandles(a, b, 1);
      if (!a.handleOut) a.handleOut = handles.handleOut;
      if (!b.handleIn) b.handleIn = handles.handleIn;
    }

    nextSegs[segmentIndex] = {
      ...nextSegs[segmentIndex],
      kind: nextKind,
      elbowRatio: nextKind === 'elbow' ? nextSegs[segmentIndex].elbowRatio ?? 0.5 : undefined,
      elbowFirstAxis:
        nextKind === 'elbow'
          ? nextSegs[segmentIndex].elbowFirstAxis ??
            (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'h' : 'v')
          : undefined,
    };

    const nextArrows = syncAllBranchRoots(
      arrows.map((ar) =>
        ar.id === arrowId ? { ...ar, nodes: nextNodes, segments: nextSegs } : ar
      )
    );
    if (arrowsEqual(prevSnapshot, nextArrows)) return false;

    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
    return true;
  },

  convertAllSegmentsKind: (arrowId, nextKind) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return false;

    const prevSnapshot = cloneArrows(arrows);
    const nextNodes = target.nodes.map(cloneNode);
    const nextSegs = target.segments.map((seg, i) => {
      const a = nextNodes[i];
      const b = nextNodes[i + 1];
      if (nextKind === 'curved' && (!a.handleOut || !b.handleIn)) {
        const handles = computeDefaultCurvedHandles(a, b, i % 2 === 0 ? 1 : -1);
        if (!a.handleOut) a.handleOut = handles.handleOut;
        if (!b.handleIn) b.handleIn = handles.handleIn;
      }
      return {
        ...seg,
        kind: nextKind,
        elbowRatio: nextKind === 'elbow' ? seg.elbowRatio ?? 0.5 : undefined,
        elbowFirstAxis:
          nextKind === 'elbow'
            ? seg.elbowFirstAxis ?? (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'h' : 'v')
            : undefined,
      };
    });

    const nextArrows = syncAllBranchRoots(
      arrows.map((ar) =>
        ar.id === arrowId ? { ...ar, nodes: nextNodes, segments: nextSegs } : ar
      )
    );
    if (arrowsEqual(prevSnapshot, nextArrows)) return false;

    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
    return true;
  },

  reverseDirection: (arrowId) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return false;

    const prevSnapshot = cloneArrows(arrows);
    const reversedNodes: ArrowPathNode[] = [...target.nodes]
      .reverse()
      .map((n) => ({
        id: n.id,
        x: n.x,
        y: n.y,
        handleIn: n.handleOut ? { ...n.handleOut } : null,
        handleOut: n.handleIn ? { ...n.handleIn } : null,
      }));
    const reversedSegs: ArrowSegmentSpec[] = [...target.segments]
      .reverse()
      .map((s) => ({
        ...s,
        elbowRatio: s.elbowRatio !== undefined ? 1 - s.elbowRatio : undefined,
        elbowFirstAxis:
          s.elbowFirstAxis === 'h' ? 'v' : s.elbowFirstAxis === 'v' ? 'h' : undefined,
      }));

    const segCount = reversedSegs.length;
    const nextArrows = arrows.map((a) => {
      if (a.id === arrowId) {
        return {
          ...a,
          nodes: reversedNodes,
          segments: reversedSegs,
          startHead: target.endHead,
          endHead: target.startHead,
          startConnection: a.attachment ? null : cloneEndpointAttachment(target.endConnection),
          endConnection: cloneEndpointAttachment(target.startConnection),
        };
      }
      if (a.attachment?.parentArrowId === arrowId) {
        return {
          ...a,
          attachment: {
            parentArrowId: arrowId,
            segmentIndex: clampNumber(
              segCount - 1 - a.attachment.segmentIndex,
              0,
              Math.max(0, segCount - 1)
            ),
            t: clampNumber(1 - a.attachment.t, 0, 1),
          },
        };
      }
      return a;
    });

    const synced = syncAllBranchRoots(nextArrows);
    saveArrowsToStorage(synced);
    set({
      arrows: synced,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
    return true;
  },

  startArrowDrag: (id) => {
    const { arrows } = get();
    const target = arrows.find((a) => a.id === id);
    if (!target || target.locked) return;
    set({
      selectedArrowId: id,
      draggingArrowId: id,
      gestureBeforeSnapshot: cloneArrows(arrows),
    });
  },

  moveArrowBy: (id, totalDx, totalDy, bounds) => {
    const { gestureBeforeSnapshot } = get();
    const source = gestureBeforeSnapshot?.find((a) => a.id === id);
    if (!source || source.locked) return;

    const translated = translateArrowNodesClamped(
      source.nodes,
      totalDx,
      totalDy,
      bounds
    );

    set((s) => {
      const updated = s.arrows.map((a) =>
        a.id === id
          ? {
              ...a,
              nodes: translated,
              startConnection: null,
              endConnection: null,
            }
          : a
      );
      return { arrows: syncAllBranchRoots(updated) };
    });
  },

  endArrowDrag: () => {
    const { draggingArrowId, arrows, gestureBeforeSnapshot, past } = get();
    if (!draggingArrowId) return;
    const changed = gestureBeforeSnapshot
      ? !arrowsEqual(gestureBeforeSnapshot, arrows)
      : false;
    if (changed && gestureBeforeSnapshot) {
      const saved = saveArrowsToStorage(arrows);
      set({
        past: [...past, gestureBeforeSnapshot].slice(-MAX_ARROW_HISTORY),
        future: [],
        draggingArrowId: null,
        gestureBeforeSnapshot: null,
        statusMessage: saved ? null : 'Could not save arrow: browser storage is full.',
      });
    } else {
      set({
        arrows: gestureBeforeSnapshot ?? arrows,
        draggingArrowId: null,
        gestureBeforeSnapshot: null,
      });
    }
  },

  startNodeEdit: (arrowId, nodeIndex, kind) => {
    const { arrows } = get();
    const target = arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return;
    set({
      selectedArrowId: arrowId,
      selectedNodeIndex: nodeIndex,
      editingNodeRef: { arrowId, nodeIndex, kind },
      gestureBeforeSnapshot: cloneArrows(arrows),
    });
  },

  moveNodeOrHandle: (
    arrowId,
    nodeIndex,
    kind,
    worldX,
    worldY,
    bounds,
    snapOverride
  ) => {
    const target = get().arrows.find((a) => a.id === arrowId);
    if (!target || target.locked) return;
    const clamped = clampArrowPointToBoard(worldX, worldY, bounds);

    // If dragging root node[0] of an attached branch, slide its attachment smoothly along parent path
    if (kind === 'node' && nodeIndex === 0 && target.attachment) {
      const parent = get().arrows.find(
        (a) => a.id === target.attachment!.parentArrowId
      );
      if (parent) {
        const hit = findClosestPointOnArrow(parent, worldX, worldY);
        if (hit) {
          set((s) => {
            const updated = s.arrows.map((a) => {
              if (a.id !== arrowId) return a;
              const nextNodes = a.nodes.map((n, idx) =>
                idx === 0 ? { ...n, x: hit.point.x, y: hit.point.y } : n
              );
              return {
                ...a,
                attachment: {
                  parentArrowId: parent.id,
                  segmentIndex: hit.segmentIndex,
                  t: hit.t,
                },
                nodes: nextNodes,
              };
            });
            return { arrows: syncAllBranchRoots(updated) };
          });
        }
        return;
      }
    }

    set((s) => {
      const updated = s.arrows.map((a) => {
        if (a.id !== arrowId) return a;
        if (kind === 'elbow') {
          const segIdx = clampNumber(nodeIndex, 0, Math.max(0, a.segments.length - 1));
          const na = a.nodes[segIdx];
          const nb = a.nodes[segIdx + 1];
          if (!na || !nb) return a;
          const axis = a.segments[segIdx]?.elbowFirstAxis ?? 'h';
          const rawRatio =
            axis === 'h'
              ? Math.abs(nb.x - na.x) > 1e-4
                ? (clamped.x - na.x) / (nb.x - na.x)
                : 0.5
              : Math.abs(nb.y - na.y) > 1e-4
                ? (clamped.y - na.y) / (nb.y - na.y)
                : 0.5;
          const nextSegs = a.segments.map((seg, i) =>
            i === segIdx
              ? { ...seg, elbowRatio: clampNumber(rawRatio, 0.08, 0.92) }
              : seg
          );
          return { ...a, routingMode: 'manual' as const, segments: nextSegs };
        }

        if (kind === 'handleIn' || kind === 'handleOut') {
          const nextNodes = a.nodes.map((n, idx) => {
            if (idx !== nodeIndex) return n;
            if (kind === 'handleIn') {
              return { ...n, handleIn: { dx: clamped.x - n.x, dy: clamped.y - n.y } };
            }
            return { ...n, handleOut: { dx: clamped.x - n.x, dy: clamped.y - n.y } };
          });
          return { ...a, routingMode: 'manual' as const, nodes: nextNodes };
        }

        // Moving an actual path node
        const isFirst = nodeIndex === 0 && !a.attachment;
        const isLast = nodeIndex === a.nodes.length - 1;
        let nextStartConn = a.startConnection;
        let nextEndConn = a.endConnection;
        let nodePoint = clamped;

        if (isFirst) {
          nextStartConn = snapOverride ? cloneEndpointAttachment(snapOverride) : null;
          if (nextStartConn) {
            nodePoint = clampArrowPointToBoard(
              nextStartConn.lastValidX,
              nextStartConn.lastValidY,
              bounds
            );
          }
        } else if (isLast) {
          nextEndConn = snapOverride ? cloneEndpointAttachment(snapOverride) : null;
          if (nextEndConn) {
            nodePoint = clampArrowPointToBoard(
              nextEndConn.lastValidX,
              nextEndConn.lastValidY,
              bounds
            );
          }
        }

        const nextNodes = a.nodes.map((n, idx) =>
          idx === nodeIndex ? { ...n, x: nodePoint.x, y: nodePoint.y } : n
        );

        const nextArrow: BoardArrow = {
          ...a,
          nodes: nextNodes,
          startConnection: nextStartConn,
          endConnection: nextEndConn,
        };

        if (
          (isFirst || isLast) &&
          nextArrow.routingMode !== 'manual' &&
          (nextArrow.startConnection || nextArrow.endConnection)
        ) {
          return resolveArrowWithConnections(nextArrow, true);
        }

        return nextArrow;
      });
      return { arrows: syncAllBranchRoots(updated) };
    });
  },

  endNodeEdit: () => {
    const { editingNodeRef, arrows, gestureBeforeSnapshot, past } = get();
    if (!editingNodeRef) return;
    const changed = gestureBeforeSnapshot
      ? !arrowsEqual(gestureBeforeSnapshot, arrows)
      : false;
    if (changed && gestureBeforeSnapshot) {
      const saved = saveArrowsToStorage(arrows);
      set({
        past: [...past, gestureBeforeSnapshot].slice(-MAX_ARROW_HISTORY),
        future: [],
        editingNodeRef: null,
        gestureBeforeSnapshot: null,
        statusMessage: saved ? null : 'Could not save arrow: browser storage is full.',
      });
    } else {
      set({
        arrows: gestureBeforeSnapshot ?? arrows,
        editingNodeRef: null,
        gestureBeforeSnapshot: null,
      });
    }
  },

  nudgeSelectedArrow: (dx, dy, bounds) => {
    const { selectedArrowId, arrows, past } = get();
    if (!selectedArrowId) return;
    const target = arrows.find((a) => a.id === selectedArrowId);
    if (!target || target.locked) return;

    const movedNodes = translateArrowNodesClamped(target.nodes, dx, dy, bounds);
    const prevSnapshot = cloneArrows(arrows);
    const nextArrows = syncAllBranchRoots(
      arrows.map((a) =>
        a.id === selectedArrowId
          ? { ...a, nodes: movedNodes, startConnection: null, endConnection: null }
          : a
      )
    );
    if (arrowsEqual(prevSnapshot, nextArrows)) return;

    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
  },

  updateArrowStyle: (id, patch) => {
    const { arrows, past } = get();
    const target = arrows.find((a) => a.id === id);
    if (!target) return;
    if (target.locked && patch.locked !== false) return;

    const prevSnapshot = cloneArrows(arrows);
    let nextNodes = target.nodes.map(cloneNode);
    if (
      patch.rotationDeltaRad !== undefined &&
      Number.isFinite(patch.rotationDeltaRad) &&
      Math.abs(patch.rotationDeltaRad) > 1e-6 &&
      !target.attachment
    ) {
      const bb = getArrowBoundingBox(target);
      nextNodes = rotateArrowNodes(
        nextNodes,
        patch.rotationDeltaRad,
        bb.centerX,
        bb.centerY
      );
    }

    const updated: BoardArrow = {
      ...target,
      nodes: nextNodes,
      color:
        (patch.color !== undefined && normalizeHexColor(patch.color)) ||
        target.color,
      strokeWidth:
        patch.strokeWidth !== undefined && Number.isFinite(patch.strokeWidth)
          ? clampNumber(patch.strokeWidth, MIN_ARROW_STROKE_WIDTH, MAX_ARROW_STROKE_WIDTH)
          : target.strokeWidth,
      opacity:
        patch.opacity !== undefined && Number.isFinite(patch.opacity)
          ? clampNumber(patch.opacity, 0.1, 1)
          : target.opacity,
      dashStyle: patch.dashStyle ?? target.dashStyle,
      lineCap: patch.lineCap ?? target.lineCap,
      lineJoin: patch.lineJoin ?? target.lineJoin,
      startHead: patch.startHead ?? target.startHead,
      endHead: patch.endHead ?? target.endHead,
      intermediateHead: patch.intermediateHead ?? target.intermediateHead,
      arrowheadSize:
        patch.arrowheadSize !== undefined && Number.isFinite(patch.arrowheadSize)
          ? clampNumber(patch.arrowheadSize, MIN_ARROWHEAD_SIZE, MAX_ARROWHEAD_SIZE)
          : target.arrowheadSize,
      locked: patch.locked !== undefined ? patch.locked : target.locked,
      label: patch.label !== undefined ? patch.label.slice(0, 48) : target.label,
    };

    const nextArrows = syncAllBranchRoots(
      arrows.map((a) => (a.id === id ? updated : a))
    );
    if (arrowsEqual(prevSnapshot, nextArrows)) return;

    saveArrowsToStorage(nextArrows);
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
    });
  },

  toggleArrowLock: (id) => {
    const target = get().arrows.find((a) => a.id === id);
    if (!target) return;
    get().updateArrowStyle(id, { locked: !target.locked });
  },

  duplicateArrow: (id, bounds) => {
    const { arrows, past } = get();
    const orig = arrows.find((a) => a.id === id);
    if (!orig) return null;
    if (arrows.length >= MAX_BOARD_ARROWS) {
      set({ statusMessage: `Arrow limit reached (${MAX_BOARD_ARROWS} maximum).` });
      return null;
    }

    const offsetNodes = translateArrowNodesClamped(orig.nodes, 0.65, -0.55, bounds).map(
      (n) => ({ ...n, id: makeArrowUid('node') })
    );
    const dup: BoardArrow = {
      ...cloneArrow(orig),
      id: makeArrowUid('arrow'),
      nodes: offsetNodes,
      segments: orig.segments.map((s) => ({ ...s, id: makeArrowUid('seg') })),
      attachment: null,
      startConnection: null,
      endConnection: null,
      locked: false,
      zIndex: allocateDuplicateLayerZ('arrow', id, arrows),
      createdAt: Date.now(),
    };

    const prevSnapshot = cloneArrows(arrows);
    const nextArrows = [...arrows, dup];
    if (!saveArrowsToStorage(nextArrows)) {
      set({ statusMessage: 'Could not save arrow duplicate: browser storage full.' });
      return null;
    }

    clearOtherLayerSelections('arrow');
    set({
      arrows: nextArrows,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
      selectedArrowId: dup.id,
      selectedNodeIndex: null,
      statusMessage: null,
    });
    return dup;
  },

  deleteArrow: (id) => {
    const { arrows, past, selectedArrowId, draggingArrowId, editingNodeRef } = get();
    const target = arrows.find((a) => a.id === id);
    if (!target) return false;
    if (target.locked) {
      set({ statusMessage: 'Arrow is locked. Unlock it before deleting.' });
      return false;
    }

    const prevSnapshot = cloneArrows(arrows);
    // Detach any direct child branches cleanly in the same atomic snapshot so Undo restores both cleanly
    const remaining = arrows
      .filter((a) => a.id !== id)
      .map((a) =>
        a.attachment?.parentArrowId === id ? { ...a, attachment: null } : a
      );

    saveArrowsToStorage(remaining);
    set({
      arrows: remaining,
      past: [...past, prevSnapshot].slice(-MAX_ARROW_HISTORY),
      future: [],
      selectedArrowId: selectedArrowId === id ? null : selectedArrowId,
      draggingArrowId: draggingArrowId === id ? null : draggingArrowId,
      editingNodeRef: editingNodeRef?.arrowId === id ? null : editingNodeRef,
      statusMessage: null,
    });
    return true;
  },

  undo: () => {
    const { past, arrows, future, selectedArrowId } = get();
    if (past.length === 0) return false;
    const prev = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const currentSnapshot = cloneArrows(arrows);
    const nextFuture = [currentSnapshot, ...future].slice(0, MAX_ARROW_HISTORY);
    saveArrowsToStorage(prev);
    const stillSelected =
      selectedArrowId && prev.some((a) => a.id === selectedArrowId)
        ? selectedArrowId
        : null;
    set({
      arrows: cloneArrows(prev),
      past: nextPast,
      future: nextFuture,
      selectedArrowId: stillSelected,
      draggingArrowId: null,
      editingNodeRef: null,
      gestureBeforeSnapshot: null,
    });
    return true;
  },

  redo: () => {
    const { future, arrows, past, selectedArrowId } = get();
    if (future.length === 0) return false;
    const next = future[0];
    const nextFuture = future.slice(1);
    const currentSnapshot = cloneArrows(arrows);
    const nextPast = [...past, currentSnapshot].slice(-MAX_ARROW_HISTORY);
    saveArrowsToStorage(next);
    const stillSelected =
      selectedArrowId && next.some((a) => a.id === selectedArrowId)
        ? selectedArrowId
        : null;
    set({
      arrows: cloneArrows(next),
      past: nextPast,
      future: nextFuture,
      selectedArrowId: stillSelected,
      draggingArrowId: null,
      editingNodeRef: null,
      gestureBeforeSnapshot: null,
    });
    return true;
  },

  renormalizeZIndices: (idMap) => {
    let changed = false;
    const nextArrows = get().arrows.map((a) => {
      const z = idMap.get(a.id);
      if (z !== undefined && z !== a.zIndex) {
        changed = true;
        return { ...a, zIndex: z };
      }
      return a;
    });
    if (!changed) return true;
    const ok = saveArrowsToStorage(nextArrows);
    if (!ok) return false;
    set({ arrows: nextArrows });
    return true;
  },

  applyArrowsBatch: (arrows, options) => {
    const cloned = cloneArrows(arrows);
    const nextArrows =
      options?.syncBranches === false ? cloned : syncAllBranchRoots(cloned);
    if (options?.persist !== false) {
      if (!saveArrowsToStorage(nextArrows)) return false;
    }
    set({ arrows: nextArrows });
    return true;
  },

  hydrateFromStorage: () => {
    const loaded = loadArrowsFromStorage();
    const prefs = loadSnapPrefsFromStorage();
    set({
      arrows: loaded.arrows,
      metadataParsedOk: loaded.parsedOk,
      snapEnabled: prefs.snapEnabled,
      snapRadius: prefs.snapRadius,
      past: [],
      future: [],
      selectedArrowId: null,
      selectedNodeIndex: null,
      draggingArrowId: null,
      editingNodeRef: null,
      gestureBeforeSnapshot: null,
    });
  },
}));

// Event-driven reactive synchronization: only arrows attached to a changed or deleted
// object recalculate or detach cleanly; unconnected arrows and idle frames do zero work.
subscribeConnectorObjectEvents((event) => {
  if (event.type === 'deleted') {
    useArrowsStore.getState().detachArrowsForDeletedTarget(event.kind, event.id);
  } else {
    useArrowsStore.getState().syncArrowsForTarget(event.kind, event.id);
  }
});

/**
 * Helper returning an arrow plus all descendant branch IDs so shared Layer Management moves them together cleanly.
 */
export function getArrowWithBranchesRefs(
  arrows: ReadonlyArray<BoardArrow>,
  rootArrowId: string
): LayerItemRef[] {
  const resultIds = new Set<string>([rootArrowId]);
  let added = true;
  while (added) {
    added = false;
    for (const a of arrows) {
      if (
        a.attachment &&
        resultIds.has(a.attachment.parentArrowId) &&
        !resultIds.has(a.id)
      ) {
        resultIds.add(a.id);
        added = true;
      }
    }
  }
  // Keep bottom-to-top relative z order of family members intact
  return arrows
    .filter((a) => resultIds.has(a.id))
    .sort((a, b) => a.zIndex - b.zIndex || a.createdAt - b.createdAt)
    .map((a) => ({ kind: 'arrow' as const, id: a.id }));
}

registerLayerStoreAdapter({
  kind: 'arrow',
  getItems: () => useArrowsStore.getState().arrows,
  applyZMap: (map) => useArrowsStore.getState().renormalizeZIndices(map),
  getSelectedId: () => useArrowsStore.getState().selectedArrowId,
  selectItem: (id) => useArrowsStore.getState().selectArrow(id),
  expandSelectionRefs: (id) =>
    getArrowWithBranchesRefs(useArrowsStore.getState().arrows, id),
});

export { ARROW_COLOR_SWATCHES };
