import {
  CONNECTOR_ANCHOR_SPECS,
  type ArrowEndpointAttachment,
  type ConnectorAnchorId,
  type ConnectorAnchorPoint,
  type ConnectorObjectAdapter,
  type ConnectorTargetBounds,
  type ConnectorTargetKind,
  type MagneticSnapCandidate,
} from '../types/connector';
import {
  getNormalizedTargetBoundaryOutline,
  projectLocalPointToTargetBoundary,
  sampleTargetBoundaryAtT,
} from './connectorBoundary';

const adapterRegistry = new Map<ConnectorTargetKind, ConnectorObjectAdapter>();

export type ConnectorObjectEvent =
  | { type: 'changed'; kind: ConnectorTargetKind; id: string }
  | { type: 'deleted'; kind: ConnectorTargetKind; id: string };

type ConnectorEventListener = (event: ConnectorObjectEvent) => void;
const eventListeners = new Set<ConnectorEventListener>();

/**
 * Registers a board object type adapter so notes, photos, PDFs, text boxes, shapes,
 * and future compatible objects expose standardized 9-point magnetic anchors.
 */
export function registerConnectorObjectAdapter(
  adapter: ConnectorObjectAdapter
): void {
  adapterRegistry.set(adapter.kind, adapter);
}

export function clearConnectorObjectAdaptersForTests(): void {
  adapterRegistry.clear();
}

export function getConnectorObjectAdapter(
  kind: ConnectorTargetKind
): ConnectorObjectAdapter | undefined {
  return adapterRegistry.get(kind);
}

export function subscribeConnectorObjectEvents(
  listener: ConnectorEventListener
): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

export function emitConnectorObjectChanged(
  kind: ConnectorTargetKind,
  id: string
): void {
  for (const listener of Array.from(eventListeners)) {
    listener({ type: 'changed', kind, id });
  }
}

export function emitConnectorObjectDeleted(
  kind: ConnectorTargetKind,
  id: string
): void {
  for (const listener of Array.from(eventListeners)) {
    listener({ type: 'deleted', kind, id });
  }
}

export function emitConnectorSnapshotDiff(
  kind: ConnectorTargetKind,
  prevItems: ReadonlyArray<{ id: string }>,
  nextItems: ReadonlyArray<{ id: string }>
): void {
  const nextMap = new Map<string, { id: string }>();
  for (const item of nextItems) {
    nextMap.set(item.id, item);
  }
  for (const prev of prevItems) {
    if (!nextMap.has(prev.id)) {
      emitConnectorObjectDeleted(kind, prev.id);
    }
  }
  for (const next of nextItems) {
    emitConnectorObjectChanged(kind, next.id);
  }
}

export function listAllConnectorTargets(): ConnectorTargetBounds[] {
  const all: ConnectorTargetBounds[] = [];
  for (const adapter of adapterRegistry.values()) {
    all.push(...adapter.listTargets());
  }
  return all;
}

export function getConnectorTargetBounds(
  kind: ConnectorTargetKind,
  id: string
): ConnectorTargetBounds | null {
  const adapter = adapterRegistry.get(kind);
  return adapter ? adapter.getTarget(id) : null;
}

export function rotateVector2D(
  x: number,
  y: number,
  rotationRad: number
): { x: number; y: number } {
  if (Math.abs(rotationRad) < 1e-7) return { x, y };
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  return {
    x: x * cos - y * sin,
    y: x * sin + y * cos,
  };
}

export function worldToTargetLocal(
  target: Pick<ConnectorTargetBounds, 'x' | 'y' | 'rotation'>,
  worldX: number,
  worldY: number
): { x: number; y: number } {
  const dx = worldX - target.x;
  const dy = worldY - target.y;
  return rotateVector2D(dx, dy, -target.rotation);
}

/**
 * Computes world positions and outward edge normals for all 9 standard anchors
 * from the target object's true geometry, dimensions, and world rotation.
 */
export function computeObjectAnchors(
  target: ConnectorTargetBounds
): ConnectorAnchorPoint[] {
  return CONNECTOR_ANCHOR_SPECS.map((spec) => {
    const localX = spec.localX * target.width;
    const localY = spec.localY * target.height;
    const worldOffset = rotateVector2D(localX, localY, target.rotation);
    const worldNormal =
      spec.normalX === 0 && spec.normalY === 0
        ? { x: 0, y: 0 }
        : rotateVector2D(spec.normalX, spec.normalY, target.rotation);

    return {
      anchorId: spec.id,
      label: spec.label,
      x: target.x + worldOffset.x,
      y: target.y + worldOffset.y,
      normalX: worldNormal.x,
      normalY: worldNormal.y,
      localOffsetX: spec.localX,
      localOffsetY: spec.localY,
    };
  });
}

export function resolveTargetAnchorPoint(
  target: ConnectorTargetBounds,
  anchorId: ConnectorAnchorId,
  customLocalOffsetX?: number,
  customLocalOffsetY?: number,
  boundaryT?: number
): ConnectorAnchorPoint {
  if (anchorId === 'boundary') {
    const w = Math.max(0.05, target.width);
    const h = Math.max(0.05, target.height);
    const rawLx = (customLocalOffsetX ?? 0) * w;
    const rawLy = (customLocalOffsetY ?? 0) * h;

    const proj =
      Math.hypot(rawLx, rawLy) < 1e-6 && boundaryT !== undefined
        ? sampleTargetBoundaryAtT(target, boundaryT)
        : projectLocalPointToTargetBoundary(target, rawLx, rawLy);

    const worldOffset = rotateVector2D(proj.x, proj.y, target.rotation);
    const worldNormal = rotateVector2D(proj.normalX, proj.normalY, target.rotation);

    return {
      anchorId: 'boundary',
      label: 'Boundary',
      x: target.x + worldOffset.x,
      y: target.y + worldOffset.y,
      normalX: worldNormal.x,
      normalY: worldNormal.y,
      localOffsetX: proj.x / w,
      localOffsetY: proj.y / h,
      boundaryT: 'perimeterT' in proj ? proj.perimeterT : proj.boundaryT,
    };
  }

  const anchors = computeObjectAnchors(target);
  const found = anchors.find((a) => a.anchorId === anchorId);
  if (found) return found;

  // Safe fallback supporting future custom normalized offsets if provided
  const lx = (customLocalOffsetX ?? 0) * target.width;
  const ly = (customLocalOffsetY ?? 0) * target.height;
  const worldOffset = rotateVector2D(lx, ly, target.rotation);
  return {
    anchorId: 'center',
    label: 'Center',
    x: target.x + worldOffset.x,
    y: target.y + worldOffset.y,
    normalX: 0,
    normalY: 0,
    localOffsetX: customLocalOffsetX ?? 0,
    localOffsetY: customLocalOffsetY ?? 0,
  };
}

export function resolveBoundaryPointAtPerimeterT(
  target: ConnectorTargetBounds,
  perimeterT: number
): ConnectorAnchorPoint {
  const w = Math.max(0.05, target.width);
  const h = Math.max(0.05, target.height);
  const sampled = sampleTargetBoundaryAtT(target, perimeterT);
  const worldOffset = rotateVector2D(sampled.x, sampled.y, target.rotation);
  const worldNormal = rotateVector2D(sampled.normalX, sampled.normalY, target.rotation);
  return {
    anchorId: 'boundary',
    label: 'Boundary',
    x: target.x + worldOffset.x,
    y: target.y + worldOffset.y,
    normalX: worldNormal.x,
    normalY: worldNormal.y,
    localOffsetX: sampled.x / w,
    localOffsetY: sampled.y / h,
    boundaryT: sampled.boundaryT,
  };
}

export function buildEndpointAttachment(
  target: ConnectorTargetBounds,
  anchor: ConnectorAnchorPoint
): ArrowEndpointAttachment {
  return {
    targetId: target.id,
    targetKind: target.kind,
    anchorId: anchor.anchorId,
    localOffsetX: anchor.localOffsetX,
    localOffsetY: anchor.localOffsetY,
    boundaryT: anchor.boundaryT,
    lastValidX: anchor.x,
    lastValidY: anchor.y,
  };
}

/**
 * Signed/unsigned Euclidean distance from world point `(px, py)` to a rotated rectangle (0 when inside).
 */
export function distancePointToOrientedBox(
  target: Pick<ConnectorTargetBounds, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  px: number,
  py: number
): number {
  const local = worldToTargetLocal(target, px, py);
  const hw = Math.max(0.05, target.width / 2);
  const hh = Math.max(0.05, target.height / 2);
  const dx = Math.max(0, Math.abs(local.x) - hw);
  const dy = Math.max(0, Math.abs(local.y) - hh);
  return Math.hypot(dx, dy);
}

/**
 * Finds the best continuous magnetic boundary point on any supported target object within
 * `snapRadius`, prioritizing frontmost z-order when objects overlap and applying subtle
 * hysteresis to prevent jitter along seams between adjacent targets.
 */
export function findBestMagneticSnap(
  worldX: number,
  worldY: number,
  snapRadius: number,
  options?: {
    activeTargetId?: string | null;
    excludeTargetId?: string | null;
    targets?: ReadonlyArray<ConnectorTargetBounds>;
  }
): MagneticSnapCandidate | null {
  const radius = Math.max(0.05, snapRadius);
  const targets = options?.targets ?? listAllConnectorTargets();
  if (targets.length === 0) return null;

  const eligible: Array<{
    target: ConnectorTargetBounds;
    boundaryDist: number;
    surfaceDist: number;
    scoreDist: number;
    isInside: boolean;
    proj: ReturnType<typeof projectLocalPointToTargetBoundary>;
  }> = [];

  for (const target of targets) {
    if (options?.excludeTargetId && target.id === options.excludeTargetId) continue;
    const isActive = options?.activeTargetId === target.id;
    const effectiveRadius = isActive ? radius * 1.12 : radius;

    const local = worldToTargetLocal(target, worldX, worldY);
    const proj = projectLocalPointToTargetBoundary(target, local.x, local.y);

    if (proj.isInside || proj.boundaryDistance <= effectiveRadius) {
      const baseSurface = proj.isInside ? 0 : proj.boundaryDistance;
      // Subtle 0.08u hysteresis stabilizes hovering near equidistant seams without trapping
      const scoreDist = isActive ? Math.max(0, baseSurface - 0.08) : baseSurface;
      eligible.push({
        target,
        boundaryDist: proj.boundaryDistance,
        surfaceDist: baseSurface,
        scoreDist,
        isInside: proj.isInside,
        proj,
      });
    }
  }

  if (eligible.length === 0) return null;

  // Overlap priority: frontmost zIndex wins when inside overlapping targets;
  // near-outside seams compare distance first, breaking close ties by zIndex then id.
  eligible.sort((a, b) => {
    if (a.isInside && b.isInside && a.target.zIndex !== b.target.zIndex) {
      return b.target.zIndex - a.target.zIndex;
    }
    if (Math.abs(a.scoreDist - b.scoreDist) > 0.02) {
      return a.scoreDist - b.scoreDist;
    }
    if (a.target.zIndex !== b.target.zIndex) {
      return b.target.zIndex - a.target.zIndex;
    }
    return a.target.id.localeCompare(b.target.id);
  });

  const best = eligible[0];
  const bestTarget = best.target;
  const w = Math.max(0.05, bestTarget.width);
  const h = Math.max(0.05, bestTarget.height);

  const worldOffset = rotateVector2D(best.proj.x, best.proj.y, bestTarget.rotation);
  const worldNormal = rotateVector2D(best.proj.normalX, best.proj.normalY, bestTarget.rotation);

  const boundaryAnchor: ConnectorAnchorPoint = {
    anchorId: 'boundary',
    label: 'Boundary',
    x: bestTarget.x + worldOffset.x,
    y: bestTarget.y + worldOffset.y,
    normalX: worldNormal.x,
    normalY: worldNormal.y,
    localOffsetX: best.proj.x / w,
    localOffsetY: best.proj.y / h,
    boundaryT: best.proj.perimeterT,
  };

  return {
    target: bestTarget,
    anchor: boundaryAnchor,
    allAnchors: computeObjectAnchors(bestTarget),
    boundaryOutline: getNormalizedTargetBoundaryOutline(bestTarget),
    distanceToEdge: best.boundaryDist,
    distanceToAnchor: best.boundaryDist,
  };
}
