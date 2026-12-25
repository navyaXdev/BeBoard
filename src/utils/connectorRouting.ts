import type {
  ArrowPathNode,
  ArrowSegmentSpec,
} from '../types/arrow';
import type {
  ArrowRoutingMode,
  ConnectorAnchorPoint,
  ConnectorTargetBounds,
} from '../types/connector';
import {
  clampNumber,
  computeDefaultCurvedHandles,
  makeArrowUid,
  type Vec2,
} from './arrowPath';
import { worldToTargetLocal } from './connectorAnchors';

function segmentCrossesTargetInterior(
  a: Vec2,
  b: Vec2,
  target: ConnectorTargetBounds,
  inset = 0.08
): boolean {
  const la = worldToTargetLocal(target, a.x, a.y);
  const lb = worldToTargetLocal(target, b.x, b.y);
  const hw = Math.max(0.05, target.width / 2 - inset);
  const hh = Math.max(0.05, target.height / 2 - inset);

  // Sample segment densely in local space (tiny fast O(1) loop)
  for (let i = 1; i < 12; i++) {
    const t = i / 12;
    const lx = la.x + (lb.x - la.x) * t;
    const ly = la.y + (lb.y - la.y) * t;
    if (Math.abs(lx) < hw && Math.abs(ly) < hh) {
      return true;
    }
  }
  return false;
}

function polylineHitsObstacles(
  pts: ReadonlyArray<Vec2>,
  obstacles: ReadonlyArray<ConnectorTargetBounds>
): number {
  let hits = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    for (const obs of obstacles) {
      if (segmentCrossesTargetInterior(pts[i], pts[i + 1], obs)) {
        hits++;
      }
    }
  }
  return hits;
}

function cleanCollinearOrthogonal(pts: ReadonlyArray<Vec2>): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) {
      out.push({ x: p.x, y: p.y });
    }
  }
  let changed = true;
  while (changed && out.length > 2) {
    changed = false;
    for (let i = 1; i < out.length - 1; i++) {
      const a = out[i - 1];
      const b = out[i];
      const c = out[i + 1];
      const sameX = Math.abs(a.x - b.x) < 1e-4 && Math.abs(b.x - c.x) < 1e-4;
      const sameY = Math.abs(a.y - b.y) < 1e-4 && Math.abs(b.y - c.y) < 1e-4;
      if (sameX || sameY) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

/**
 * Computes obstacle-aware orthogonal H/V waypoints between `start` and `end`,
 * departing cleanly along anchor normals and routing around connected object interiors.
 */
export function buildSmartElbowPolyline(params: {
  start: Vec2;
  end: Vec2;
  startAnchor?: ConnectorAnchorPoint | null;
  endAnchor?: ConnectorAnchorPoint | null;
  startTarget?: ConnectorTargetBounds | null;
  endTarget?: ConnectorTargetBounds | null;
}): Vec2[] {
  const { start, end, startAnchor, endAnchor, startTarget, endTarget } = params;
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  if (dist < 1e-4) return [{ ...start }, { ...end }];

  const obstacles: ConnectorTargetBounds[] = [];
  if (startTarget) obstacles.push(startTarget);
  if (endTarget && endTarget.id !== startTarget?.id) obstacles.push(endTarget);

  const stub = clampNumber(dist * 0.22, 0.36, 0.72);
  const hasStartNorm =
    Boolean(startAnchor) &&
    (Math.abs(startAnchor!.normalX) > 0.05 || Math.abs(startAnchor!.normalY) > 0.05);
  const hasEndNorm =
    Boolean(endAnchor) &&
    (Math.abs(endAnchor!.normalX) > 0.05 || Math.abs(endAnchor!.normalY) > 0.05);

  const sOut = hasStartNorm
    ? {
        x: start.x + (Math.abs(startAnchor!.normalX) >= Math.abs(startAnchor!.normalY) ? Math.sign(startAnchor!.normalX) * stub : 0),
        y: start.y + (Math.abs(startAnchor!.normalY) > Math.abs(startAnchor!.normalX) ? Math.sign(startAnchor!.normalY) * stub : 0),
      }
    : { ...start };

  const eOut = hasEndNorm
    ? {
        x: end.x + (Math.abs(endAnchor!.normalX) >= Math.abs(endAnchor!.normalY) ? Math.sign(endAnchor!.normalX) * stub : 0),
        y: end.y + (Math.abs(endAnchor!.normalY) > Math.abs(endAnchor!.normalX) ? Math.sign(endAnchor!.normalY) * stub : 0),
      }
    : { ...end };

  const candidates: Vec2[][] = [];
  const midX = (sOut.x + eOut.x) / 2;
  const midY = (sOut.y + eOut.y) / 2;

  // Candidate 1: H-first through midpoint X
  candidates.push(
    cleanCollinearOrthogonal([
      start,
      sOut,
      { x: midX, y: sOut.y },
      { x: midX, y: eOut.y },
      eOut,
      end,
    ])
  );

  // Candidate 2: V-first through midpoint Y
  candidates.push(
    cleanCollinearOrthogonal([
      start,
      sOut,
      { x: sOut.x, y: midY },
      { x: eOut.x, y: midY },
      eOut,
      end,
    ])
  );

  // Candidate 3 & 4: direct L-routes from stubs
  candidates.push(
    cleanCollinearOrthogonal([start, sOut, { x: eOut.x, y: sOut.y }, eOut, end])
  );
  candidates.push(
    cleanCollinearOrthogonal([start, sOut, { x: sOut.x, y: eOut.y }, eOut, end])
  );

  // Detour candidates clearing bounding hull above/below/left/right of connected objects
  if (obstacles.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const ob of obstacles) {
      const cos = Math.abs(Math.cos(ob.rotation));
      const sin = Math.abs(Math.sin(ob.rotation));
      const hw = (ob.width / 2) * cos + (ob.height / 2) * sin + 0.45;
      const hh = (ob.width / 2) * sin + (ob.height / 2) * cos + 0.45;
      minX = Math.min(minX, ob.x - hw);
      maxX = Math.max(maxX, ob.x + hw);
      minY = Math.min(minY, ob.y - hh);
      maxY = Math.max(maxY, ob.y + hh);
    }

    for (const detourY of [maxY, minY]) {
      candidates.push(
        cleanCollinearOrthogonal([
          start,
          sOut,
          { x: sOut.x, y: detourY },
          { x: eOut.x, y: detourY },
          eOut,
          end,
        ])
      );
    }
    for (const detourX of [minX, maxX]) {
      candidates.push(
        cleanCollinearOrthogonal([
          start,
          sOut,
          { x: detourX, y: sOut.y },
          { x: detourX, y: eOut.y },
          eOut,
          end,
        ])
      );
    }
  }

  let bestPts = candidates[0];
  let bestScore = Infinity;

  for (const cand of candidates) {
    const obstaclePenalty = polylineHitsObstacles(cand, obstacles) * 1000;
    let len = 0;
    for (let i = 0; i < cand.length - 1; i++) {
      len += Math.hypot(cand[i + 1].x - cand[i].x, cand[i + 1].y - cand[i].y);
    }
    const bendPenalty = Math.max(0, cand.length - 2) * 0.25;
    const score = obstaclePenalty + len + bendPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestPts = cand;
    }
  }

  return bestPts.length >= 2 ? bestPts : [start, end];
}

/**
 * Computes updated nodes + segments cleanly for a connector's routing mode.
 */
export function routeConnectedArrowPath(params: {
  routingMode: ArrowRoutingMode;
  existingNodes: ReadonlyArray<ArrowPathNode>;
  existingSegments: ReadonlyArray<ArrowSegmentSpec>;
  startPoint: Vec2;
  endPoint: Vec2;
  startAnchor?: ConnectorAnchorPoint | null;
  endAnchor?: ConnectorAnchorPoint | null;
  startTarget?: ConnectorTargetBounds | null;
  endTarget?: ConnectorTargetBounds | null;
  updateStartCoord: boolean;
  updateEndCoord: boolean;
}): { nodes: ArrowPathNode[]; segments: ArrowSegmentSpec[] } {
  const {
    routingMode,
    existingNodes,
    existingSegments,
    startPoint,
    endPoint,
    startAnchor,
    endAnchor,
    startTarget,
    endTarget,
    updateStartCoord,
    updateEndCoord,
  } = params;

  const firstId = existingNodes[0]?.id ?? makeArrowUid('node');
  const lastId =
    existingNodes[existingNodes.length - 1]?.id ?? makeArrowUid('node');

  if (routingMode === 'manual') {
    const nextNodes = existingNodes.map((n, idx) => {
      if (idx === 0 && updateStartCoord) {
        return {
          ...n,
          x: startPoint.x,
          y: startPoint.y,
          handleIn: n.handleIn ? { ...n.handleIn } : null,
          handleOut: n.handleOut ? { ...n.handleOut } : null,
        };
      }
      if (idx === existingNodes.length - 1 && updateEndCoord) {
        return {
          ...n,
          x: endPoint.x,
          y: endPoint.y,
          handleIn: n.handleIn ? { ...n.handleIn } : null,
          handleOut: n.handleOut ? { ...n.handleOut } : null,
        };
      }
      return {
        ...n,
        handleIn: n.handleIn ? { ...n.handleIn } : null,
        handleOut: n.handleOut ? { ...n.handleOut } : null,
      };
    });
    return {
      nodes: nextNodes,
      segments: existingSegments.map((s) => ({ ...s })),
    };
  }

  if (routingMode === 'direct') {
    return {
      nodes: [
        { id: firstId, x: startPoint.x, y: startPoint.y, handleIn: null, handleOut: null },
        { id: lastId, x: endPoint.x, y: endPoint.y, handleIn: null, handleOut: null },
      ],
      segments: [
        {
          id: existingSegments[0]?.id ?? makeArrowUid('seg'),
          kind: 'straight',
        },
      ],
    };
  }

  if (routingMode === 'curved') {
    const dist = Math.hypot(endPoint.x - startPoint.x, endPoint.y - startPoint.y);
    const tension = clampNumber(dist * 0.42, 0.45, 3.2);
    const fallback = computeDefaultCurvedHandles(startPoint, endPoint, 1);

    const hasStartNorm =
      Boolean(startAnchor) &&
      (Math.abs(startAnchor!.normalX) > 0.05 || Math.abs(startAnchor!.normalY) > 0.05);
    const hasEndNorm =
      Boolean(endAnchor) &&
      (Math.abs(endAnchor!.normalX) > 0.05 || Math.abs(endAnchor!.normalY) > 0.05);

    const handleOut = hasStartNorm
      ? {
          dx: startAnchor!.normalX * tension,
          dy: startAnchor!.normalY * tension,
        }
      : fallback.handleOut;
    const handleIn = hasEndNorm
      ? {
          dx: endAnchor!.normalX * tension,
          dy: endAnchor!.normalY * tension,
        }
      : fallback.handleIn;

    return {
      nodes: [
        {
          id: firstId,
          x: startPoint.x,
          y: startPoint.y,
          handleIn: null,
          handleOut,
        },
        {
          id: lastId,
          x: endPoint.x,
          y: endPoint.y,
          handleIn,
          handleOut: null,
        },
      ],
      segments: [
        {
          id: existingSegments[0]?.id ?? makeArrowUid('seg'),
          kind: 'curved',
        },
      ],
    };
  }

  // 'elbow' routing: clean multi-bend obstacle-avoiding orthogonal polyline
  const poly = buildSmartElbowPolyline({
    start: startPoint,
    end: endPoint,
    startAnchor,
    endAnchor,
    startTarget,
    endTarget,
  });

  const nodes: ArrowPathNode[] = poly.map((p, idx) => ({
    id:
      idx === 0
        ? firstId
        : idx === poly.length - 1
          ? lastId
          : existingNodes[idx]?.id ?? makeArrowUid('node'),
    x: p.x,
    y: p.y,
    handleIn: null,
    handleOut: null,
  }));
  const segments: ArrowSegmentSpec[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    segments.push({
      id: existingSegments[i]?.id ?? makeArrowUid('seg'),
      kind: 'straight',
    });
  }
  return { nodes, segments };
}
