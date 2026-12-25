import type { BoardBounds } from '../types/board';
import {
  ARROW_BOARD_MARGIN,
  type ArrowBranchAttachment,
  type ArrowControlHandleOffset,
  type ArrowPathNode,
  type ArrowSegmentKind,
  type ArrowSegmentSpec,
  type BoardArrow,
} from '../types/arrow';

export interface Vec2 {
  x: number;
  y: number;
}

export interface ArrowSampledPoint {
  x: number;
  y: number;
  segmentIndex: number;
  t: number;
}

export interface ArrowPathHit {
  segmentIndex: number;
  t: number;
  point: Vec2;
  distance: number;
}

export function clampNumber(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function makeArrowUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function clampArrowPointToBoard(
  x: number,
  y: number,
  bounds: BoardBounds
): Vec2 {
  const minX = bounds.left + ARROW_BOARD_MARGIN;
  const maxX = bounds.right - ARROW_BOARD_MARGIN;
  const minY = bounds.bottom + ARROW_BOARD_MARGIN;
  const maxY = bounds.top - ARROW_BOARD_MARGIN;
  return {
    x: minX <= maxX ? clampNumber(x, minX, maxX) : (bounds.left + bounds.right) / 2,
    y: minY <= maxY ? clampNumber(y, minY, maxY) : (bounds.top + bounds.bottom) / 2,
  };
}

/**
 * Resolves absolute Bezier control points (c1, c2) for a segment `[nodeA -> nodeB]`.
 */
export function resolveSegmentCubicControls(
  nodeA: ArrowPathNode,
  nodeB: ArrowPathNode
): { c1: Vec2; c2: Vec2 } {
  const dx = nodeB.x - nodeA.x;
  const dy = nodeB.y - nodeA.y;
  const len = Math.hypot(dx, dy);

  const defaultOut: ArrowControlHandleOffset =
    len > 1e-5
      ? {
          dx: dx * 0.34 - dy * 0.22,
          dy: dy * 0.34 + dx * 0.22,
        }
      : { dx: 0.3, dy: 0.3 };

  const defaultIn: ArrowControlHandleOffset =
    len > 1e-5
      ? {
          dx: -dx * 0.34 - dy * 0.22,
          dy: -dy * 0.34 + dx * 0.22,
        }
      : { dx: -0.3, dy: 0.3 };

  const hOut = nodeA.handleOut ?? defaultOut;
  const hIn = nodeB.handleIn ?? defaultIn;

  return {
    c1: { x: nodeA.x + hOut.dx, y: nodeA.y + hOut.dy },
    c2: { x: nodeB.x + hIn.dx, y: nodeB.y + hIn.dy },
  };
}

export function computeDefaultCurvedHandles(
  a: Vec2,
  b: Vec2,
  bendSign = 1
): { handleOut: ArrowControlHandleOffset; handleIn: ArrowControlHandleOffset } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return {
    handleOut: {
      dx: dx * 0.34 - dy * 0.24 * bendSign,
      dy: dy * 0.34 + dx * 0.24 * bendSign,
    },
    handleIn: {
      dx: -dx * 0.34 - dy * 0.24 * bendSign,
      dy: -dy * 0.34 + dx * 0.24 * bendSign,
    },
  };
}

/**
 * Computes orthogonal elbow corners [a, m1, m2, b] for an elbow segment.
 */
export function computeElbowCornerPoints(
  nodeA: ArrowPathNode,
  nodeB: ArrowPathNode,
  seg?: Pick<ArrowSegmentSpec, 'elbowRatio' | 'elbowFirstAxis'>
): Vec2[] {
  const ratio = clampNumber(seg?.elbowRatio ?? 0.5, 0.08, 0.92);
  const dx = nodeB.x - nodeA.x;
  const dy = nodeB.y - nodeA.y;
  const axis: 'h' | 'v' =
    seg?.elbowFirstAxis ?? (Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v');

  if (axis === 'h') {
    const midX = nodeA.x + dx * ratio;
    return [
      { x: nodeA.x, y: nodeA.y },
      { x: midX, y: nodeA.y },
      { x: midX, y: nodeB.y },
      { x: nodeB.x, y: nodeB.y },
    ];
  }

  const midY = nodeA.y + dy * ratio;
  return [
    { x: nodeA.x, y: nodeA.y },
    { x: nodeA.x, y: midY },
    { x: nodeB.x, y: midY },
    { x: nodeB.x, y: nodeB.y },
  ];
}

function evalCubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

function evalCubicTangent(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number,
  allowInteriorFallback = true
): Vec2 {
  const u = 1 - t;
  const dx =
    3 * u * u * (p1.x - p0.x) +
    6 * u * t * (p2.x - p1.x) +
    3 * t * t * (p3.x - p2.x);
  const dy =
    3 * u * u * (p1.y - p0.y) +
    6 * u * t * (p2.y - p1.y) +
    3 * t * t * (p3.y - p2.y);
  const len = Math.hypot(dx, dy);
  if (len > 1e-6) return { x: dx / len, y: dy / len };

  // When an endpoint handle coincides with its anchor (p1==p0 or p2==p3), sample limit tangent nearby
  if (allowInteriorFallback) {
    const nudgeT = t <= 0.01 ? 0.012 : t >= 0.99 ? 0.988 : t + 0.01;
    const alt = evalCubicTangent(p0, p1, p2, p3, nudgeT, false);
    return alt;
  }

  const fallbackX = p3.x - p0.x;
  const fallbackY = p3.y - p0.y;
  const flen = Math.hypot(fallbackX, fallbackY);
  return flen > 1e-6
    ? { x: fallbackX / flen, y: fallbackY / flen }
    : { x: 1, y: 0 };
}

function evalPolylineAtT(pts: ReadonlyArray<Vec2>, rawT: number): { point: Vec2; tangent: Vec2 } {
  const t = clampNumber(rawT, 0, 1);
  if (pts.length === 0) return { point: { x: 0, y: 0 }, tangent: { x: 1, y: 0 } };
  if (pts.length === 1) return { point: { ...pts[0] }, tangent: { x: 1, y: 0 } };

  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLengths.push(l);
    total += l;
  }

  if (total < 1e-6) {
    return { point: { ...pts[0] }, tangent: { x: 1, y: 0 } };
  }

  const targetDist = t * total;
  let accum = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const l = segLengths[i];
    if (l < 1e-6) continue;
    if (accum + l >= targetDist || i === segLengths.length - 1) {
      const localT = clampNumber((targetDist - accum) / l, 0, 1);
      const a = pts[i];
      const b = pts[i + 1];
      return {
        point: {
          x: a.x + (b.x - a.x) * localT,
          y: a.y + (b.y - a.y) * localT,
        },
        tangent: {
          x: (b.x - a.x) / l,
          y: (b.y - a.y) / l,
        },
      };
    }
    accum += l;
  }

  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const d = Math.hypot(last.x - prev.x, last.y - prev.y) || 1;
  return {
    point: { ...last },
    tangent: { x: (last.x - prev.x) / d, y: (last.y - prev.y) / d },
  };
}

/**
 * Evaluates exact world coordinate & unit tangent along segment `segmentIndex` at `t in [0, 1]`.
 */
export function evaluateSegmentPointAndTangent(
  nodes: ReadonlyArray<ArrowPathNode>,
  segments: ReadonlyArray<ArrowSegmentSpec>,
  segmentIndex: number,
  rawT: number
): { point: Vec2; tangent: Vec2 } {
  if (nodes.length < 2) {
    const p = nodes[0] ?? { x: 0, y: 0 };
    return { point: { x: p.x, y: p.y }, tangent: { x: 1, y: 0 } };
  }

  const segCount = nodes.length - 1;
  const safeSeg = clampNumber(Math.floor(segmentIndex), 0, segCount - 1);
  const t = clampNumber(rawT, 0, 1);
  const a = nodes[safeSeg];
  const b = nodes[safeSeg + 1];
  const spec = segments[safeSeg];
  const kind: ArrowSegmentKind = spec?.kind ?? 'straight';

  if (kind === 'curved') {
    const { c1, c2 } = resolveSegmentCubicControls(a, b);
    return {
      point: evalCubic(a, c1, c2, b, t),
      tangent: evalCubicTangent(a, c1, c2, b, t),
    };
  }

  if (kind === 'elbow') {
    const elbowPts = computeElbowCornerPoints(a, b, spec);
    return evalPolylineAtT(elbowPts, t);
  }

  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return {
    point: { x: a.x + dx * t, y: a.y + dy * t },
    tangent: len > 1e-6 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 },
  };
}

/**
 * Samples one segment `[segIdx -> segIdx+1]` cleanly into polyline samples with parametric t.
 */
export function sampleArrowSegment(
  nodes: ReadonlyArray<ArrowPathNode>,
  segments: ReadonlyArray<ArrowSegmentSpec>,
  segIdx: number,
  curveSubdivisions = 26
): ArrowSampledPoint[] {
  const a = nodes[segIdx];
  const b = nodes[segIdx + 1];
  if (!a || !b) return [];
  const spec = segments[segIdx];
  const kind: ArrowSegmentKind = spec?.kind ?? 'straight';

  if (kind === 'curved') {
    const { c1, c2 } = resolveSegmentCubicControls(a, b);
    const out: ArrowSampledPoint[] = [];
    for (let i = 0; i <= curveSubdivisions; i++) {
      const t = i / curveSubdivisions;
      const pt = evalCubic(a, c1, c2, b, t);
      out.push({ x: pt.x, y: pt.y, segmentIndex: segIdx, t });
    }
    return out;
  }

  if (kind === 'elbow') {
    const corners = computeElbowCornerPoints(a, b, spec);
    let total = 0;
    const lens: number[] = [];
    for (let i = 0; i < corners.length - 1; i++) {
      const l = Math.hypot(corners[i + 1].x - corners[i].x, corners[i + 1].y - corners[i].y);
      lens.push(l);
      total += l;
    }
    const out: ArrowSampledPoint[] = [{ x: corners[0].x, y: corners[0].y, segmentIndex: segIdx, t: 0 }];
    let accum = 0;
    for (let i = 0; i < lens.length; i++) {
      accum += lens[i];
      if (lens[i] > 1e-6 || i === lens.length - 1) {
        out.push({
          x: corners[i + 1].x,
          y: corners[i + 1].y,
          segmentIndex: segIdx,
          t: total > 1e-6 ? accum / total : (i + 1) / lens.length,
        });
      }
    }
    return out;
  }

  return [
    { x: a.x, y: a.y, segmentIndex: segIdx, t: 0 },
    { x: b.x, y: b.y, segmentIndex: segIdx, t: 1 },
  ];
}

/**
 * Tessellates an entire arrow path into polyline points + per-node tangent directions.
 */
export function sampleFullArrowPath(
  nodes: ReadonlyArray<ArrowPathNode>,
  segments: ReadonlyArray<ArrowSegmentSpec>,
  curveSubdivisions = 26
): {
  samples: ArrowSampledPoint[];
  startTangent: Vec2;
  endTangent: Vec2;
  jointFrames: Array<{ point: Vec2; tangent: Vec2 }>;
} {
  if (nodes.length < 2) {
    const pt = nodes[0] ?? { x: 0, y: 0 };
    return {
      samples: [{ x: pt.x, y: pt.y, segmentIndex: 0, t: 0 }],
      startTangent: { x: 1, y: 0 },
      endTangent: { x: 1, y: 0 },
      jointFrames: [],
    };
  }

  const samples: ArrowSampledPoint[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    const segPts = sampleArrowSegment(nodes, segments, i, curveSubdivisions);
    if (i === 0) {
      samples.push(...segPts);
    } else {
      samples.push(...segPts.slice(1));
    }
  }

  const firstEval = evaluateSegmentPointAndTangent(nodes, segments, 0, 0);
  const lastEval = evaluateSegmentPointAndTangent(
    nodes,
    segments,
    nodes.length - 2,
    1
  );

  const jointFrames: Array<{ point: Vec2; tangent: Vec2 }> = [];
  for (let j = 1; j < nodes.length - 1; j++) {
    const prevTan = evaluateSegmentPointAndTangent(nodes, segments, j - 1, 1).tangent;
    const nextTan = evaluateSegmentPointAndTangent(nodes, segments, j, 0).tangent;
    const sx = prevTan.x + nextTan.x;
    const sy = prevTan.y + nextTan.y;
    const sl = Math.hypot(sx, sy);
    const tangent =
      sl > 1e-5 ? { x: sx / sl, y: sy / sl } : prevTan;
    jointFrames.push({
      point: { x: nodes[j].x, y: nodes[j].y },
      tangent,
    });
  }

  return {
    samples,
    startTangent: firstEval.tangent,
    endTangent: lastEval.tangent,
    jointFrames,
  };
}

/**
 * Closest point & distance hit-test along all segments (straight, curved, or elbow).
 */
export function findClosestPointOnArrow(
  arrow: Pick<BoardArrow, 'nodes' | 'segments'>,
  px: number,
  py: number,
  maxDistance = Infinity
): ArrowPathHit | null {
  if (arrow.nodes.length < 2) return null;
  let best: ArrowPathHit | null = null;
  let bestDistSq = maxDistance * maxDistance;

  for (let segIdx = 0; segIdx < arrow.nodes.length - 1; segIdx++) {
    const segSamples = sampleArrowSegment(arrow.nodes, arrow.segments, segIdx, 28);
    for (let i = 0; i < segSamples.length - 1; i++) {
      const a = segSamples[i];
      const b = segSamples[i + 1];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abLenSq = abx * abx + aby * aby;
      let u = 0;
      if (abLenSq > 1e-9) {
        u = clampNumber(((px - a.x) * abx + (py - a.y) * aby) / abLenSq, 0, 1);
      }
      const cx = a.x + abx * u;
      const cy = a.y + aby * u;
      const dx = px - cx;
      const dy = py - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = {
          segmentIndex: segIdx,
          t: a.t + (b.t - a.t) * u,
          point: { x: cx, y: cy },
          distance: Math.sqrt(distSq),
        };
      }
    }
  }

  return best;
}

/**
 * Exact De Casteljau split for a cubic Bezier segment at parameter t in (0, 1),
 * preserving exact curve shape after point insertion.
 */
export function subdivideCubicSegment(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number
): {
  splitPoint: Vec2;
  leftOut: ArrowControlHandleOffset;
  midIn: ArrowControlHandleOffset;
  midOut: ArrowControlHandleOffset;
  rightIn: ArrowControlHandleOffset;
} {
  const lerp = (a: Vec2, b: Vec2): Vec2 => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  const q0 = lerp(p0, p1);
  const q1 = lerp(p1, p2);
  const q2 = lerp(p2, p3);
  const r0 = lerp(q0, q1);
  const r1 = lerp(q1, q2);
  const s = lerp(r0, r1);
  return {
    splitPoint: s,
    leftOut: { dx: q0.x - p0.x, dy: q0.y - p0.y },
    midIn: { dx: r0.x - s.x, dy: r0.y - s.y },
    midOut: { dx: r1.x - s.x, dy: r1.y - s.y },
    rightIn: { dx: q2.x - p3.x, dy: q2.y - p3.y },
  };
}

/**
 * Inserts a control point along `segmentIndex` at parameter `t`, preserving curves seamlessly.
 */
export function insertPointIntoArrowPath(
  nodes: ReadonlyArray<ArrowPathNode>,
  segments: ReadonlyArray<ArrowSegmentSpec>,
  segmentIndex: number,
  rawT: number
): {
  nodes: ArrowPathNode[];
  segments: ArrowSegmentSpec[];
  insertedNodeId: string;
  splitSegIndex: number;
  splitT: number;
} {
  const safeSeg = clampNumber(Math.floor(segmentIndex), 0, Math.max(0, nodes.length - 2));
  const t = clampNumber(rawT, 0.05, 0.95);
  const nextNodes: ArrowPathNode[] = nodes.map((n) => ({
    ...n,
    handleIn: n.handleIn ? { ...n.handleIn } : null,
    handleOut: n.handleOut ? { ...n.handleOut } : null,
  }));
  const nextSegments = segments.map((s) => ({ ...s }));
  const segSpec = nextSegments[safeSeg] ?? { id: makeArrowUid('seg'), kind: 'straight' as const };

  const nodeA = nextNodes[safeSeg];
  const nodeB = nextNodes[safeSeg + 1];
  const insertedId = makeArrowUid('node');

  let newNode: ArrowPathNode;
  let leftSeg: ArrowSegmentSpec;
  let rightSeg: ArrowSegmentSpec;

  if (segSpec.kind === 'curved') {
    const { c1, c2 } = resolveSegmentCubicControls(nodeA, nodeB);
    const sub = subdivideCubicSegment(nodeA, c1, c2, nodeB, t);
    nodeA.handleOut = sub.leftOut;
    nodeB.handleIn = sub.rightIn;
    newNode = {
      id: insertedId,
      x: sub.splitPoint.x,
      y: sub.splitPoint.y,
      handleIn: sub.midIn,
      handleOut: sub.midOut,
    };
    leftSeg = { ...segSpec, id: segSpec.id };
    rightSeg = { id: makeArrowUid('seg'), kind: 'curved' };
  } else {
    const evaluated = evaluateSegmentPointAndTangent(nextNodes, nextSegments, safeSeg, t);
    newNode = {
      id: insertedId,
      x: evaluated.point.x,
      y: evaluated.point.y,
      handleIn: null,
      handleOut: null,
    };
    const kind: ArrowSegmentKind = segSpec.kind === 'elbow' ? 'elbow' : 'straight';
    leftSeg = {
      ...segSpec,
      id: segSpec.id,
      kind,
    };
    rightSeg = {
      id: makeArrowUid('seg'),
      kind,
      elbowRatio: 0.5,
      elbowFirstAxis: segSpec.elbowFirstAxis,
    };
  }

  nextNodes.splice(safeSeg + 1, 0, newNode);
  nextSegments.splice(safeSeg, 1, leftSeg, rightSeg);

  return {
    nodes: nextNodes,
    segments: nextSegments,
    insertedNodeId: insertedId,
    splitSegIndex: safeSeg,
    splitT: t,
  };
}

/**
 * Removes an editable node at `nodeIndex` (while keeping >= 2 nodes).
 */
export function removePointFromArrowPath(
  nodes: ReadonlyArray<ArrowPathNode>,
  segments: ReadonlyArray<ArrowSegmentSpec>,
  nodeIndex: number
): { nodes: ArrowPathNode[]; segments: ArrowSegmentSpec[] } | null {
  if (nodes.length <= 2) return null;
  if (nodeIndex < 0 || nodeIndex >= nodes.length) return null;

  const nextNodes: ArrowPathNode[] = nodes.map((n) => ({
    ...n,
    handleIn: n.handleIn ? { ...n.handleIn } : null,
    handleOut: n.handleOut ? { ...n.handleOut } : null,
  }));
  const nextSegments = segments.map((s) => ({ ...s }));

  if (nodeIndex === 0) {
    nextNodes.splice(0, 1);
    nextSegments.splice(0, 1);
  } else if (nodeIndex === nextNodes.length - 1) {
    nextNodes.pop();
    nextSegments.pop();
  } else {
    const leftSeg = nextSegments[nodeIndex - 1];
    const rightSeg = nextSegments[nodeIndex];
    const mergedKind: ArrowSegmentKind =
      leftSeg?.kind === 'curved' || rightSeg?.kind === 'curved'
        ? 'curved'
        : leftSeg?.kind === 'elbow'
          ? 'elbow'
          : 'straight';
    nextNodes.splice(nodeIndex, 1);
    nextSegments.splice(nodeIndex - 1, 2, {
      id: leftSeg?.id ?? makeArrowUid('seg'),
      kind: mergedKind,
      elbowRatio: leftSeg?.elbowRatio,
      elbowFirstAxis: leftSeg?.elbowFirstAxis,
    });
  }

  return { nodes: nextNodes, segments: nextSegments };
}

/**
 * Simplifies raw freehand points via Ramer-Douglas-Peucker and fits smooth cubic tangents.
 */
export function simplifyFreeformToArrowPath(
  rawPoints: ReadonlyArray<Vec2>,
  epsilon = 0.14,
  maxPoints = 18
): { nodes: ArrowPathNode[]; segments: ArrowSegmentSpec[] } {
  if (rawPoints.length < 2) {
    const p = rawPoints[0] ?? { x: 0, y: 0 };
    return {
      nodes: [
        { id: makeArrowUid('node'), x: p.x, y: p.y },
        { id: makeArrowUid('node'), x: p.x + 1.0, y: p.y },
      ],
      segments: [{ id: makeArrowUid('seg'), kind: 'curved' }],
    };
  }

  const deduped: Vec2[] = [rawPoints[0]];
  for (let i = 1; i < rawPoints.length; i++) {
    const prev = deduped[deduped.length - 1];
    if (Math.hypot(rawPoints[i].x - prev.x, rawPoints[i].y - prev.y) >= 0.08 || i === rawPoints.length - 1) {
      deduped.push(rawPoints[i]);
    }
  }

  const rdp = (pts: ReadonlyArray<Vec2>, tol: number): Vec2[] => {
    if (pts.length <= 2) return [...pts];
    const start = pts[0];
    const end = pts[pts.length - 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const segLenSq = dx * dx + dy * dy;

    let maxD = -1;
    let idx = 1;
    for (let i = 1; i < pts.length - 1; i++) {
      let d: number;
      if (segLenSq < 1e-8) {
        d = Math.hypot(pts[i].x - start.x, pts[i].y - start.y);
      } else {
        d = Math.abs(dy * pts[i].x - dx * pts[i].y + end.x * start.y - end.y * start.x) / Math.sqrt(segLenSq);
      }
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }

    if (maxD > tol) {
      const left = rdp(pts.slice(0, idx + 1), tol);
      const right = rdp(pts.slice(idx), tol);
      return [...left.slice(0, -1), ...right];
    }
    return [start, end];
  };

  let curTol = epsilon;
  let simplified = rdp(deduped, curTol);
  while (simplified.length > maxPoints && curTol < 1.2) {
    curTol *= 1.35;
    simplified = rdp(deduped, curTol);
  }
  if (simplified.length < 2) {
    simplified = [deduped[0], deduped[deduped.length - 1]];
  }

  // Fit smooth Catmull-Rom-style cubic Bezier handles
  const nodes: ArrowPathNode[] = simplified.map((pt, i) => {
    const prev = simplified[Math.max(0, i - 1)];
    const next = simplified[Math.min(simplified.length - 1, i + 1)];
    const tanX = (next.x - prev.x) * 0.22;
    const tanY = (next.y - prev.y) * 0.22;
    return {
      id: makeArrowUid('node'),
      x: pt.x,
      y: pt.y,
      handleIn: i > 0 ? { dx: -tanX, dy: -tanY } : null,
      handleOut: i < simplified.length - 1 ? { dx: tanX, dy: tanY } : null,
    };
  });

  const segments: ArrowSegmentSpec[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    segments.push({ id: makeArrowUid('seg'), kind: 'curved' });
  }
  return { nodes, segments };
}

export function getArrowBoundingBox(
  arrow: Pick<BoardArrow, 'nodes' | 'segments' | 'strokeWidth' | 'arrowheadSize'>
): { minX: number; maxX: number; minY: number; maxY: number; centerX: number; centerY: number } {
  const { samples } = sampleFullArrowPath(arrow.nodes, arrow.segments, 18);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of samples) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  for (const n of arrow.nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }
  if (!Number.isFinite(minX)) {
    minX = maxX = minY = maxY = 0;
  }
  const pad = Math.max(0.18, arrow.strokeWidth * 2 * arrow.arrowheadSize);
  minX -= pad;
  maxX += pad;
  minY -= pad;
  maxY += pad;
  return {
    minX,
    maxX,
    minY,
    maxY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2,
  };
}

/**
 * Translates an entire arrow rigidly by `(dx, dy)` inside bounds without distorting curves or angles.
 */
export function translateArrowNodesClamped(
  nodes: ReadonlyArray<ArrowPathNode>,
  dx: number,
  dy: number,
  bounds: BoardBounds
): ArrowPathNode[] {
  if (nodes.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }

  const bLeft = bounds.left + ARROW_BOARD_MARGIN;
  const bRight = bounds.right - ARROW_BOARD_MARGIN;
  const bBottom = bounds.bottom + ARROW_BOARD_MARGIN;
  const bTop = bounds.top - ARROW_BOARD_MARGIN;

  let clampedDx = dx;
  let clampedDy = dy;
  if (maxX - minX <= bRight - bLeft) {
    clampedDx = clampNumber(dx, bLeft - minX, bRight - maxX);
  }
  if (maxY - minY <= bTop - bBottom) {
    clampedDy = clampNumber(dy, bBottom - minY, bTop - maxY);
  }

  return nodes.map((n) => ({
    ...n,
    x: n.x + clampedDx,
    y: n.y + clampedDy,
    handleIn: n.handleIn ? { ...n.handleIn } : null,
    handleOut: n.handleOut ? { ...n.handleOut } : null,
  }));
}

/**
 * Rotates an entire arrow around its centroid cleanly (nodes + tangent handles).
 */
export function rotateArrowNodes(
  nodes: ReadonlyArray<ArrowPathNode>,
  deltaRad: number,
  pivotX: number,
  pivotY: number
): ArrowPathNode[] {
  const cos = Math.cos(deltaRad);
  const sin = Math.sin(deltaRad);
  return nodes.map((n) => {
    const rx = n.x - pivotX;
    const ry = n.y - pivotY;
    return {
      ...n,
      x: pivotX + rx * cos - ry * sin,
      y: pivotY + rx * sin + ry * cos,
      handleIn: n.handleIn
        ? {
            dx: n.handleIn.dx * cos - n.handleIn.dy * sin,
            dy: n.handleIn.dx * sin + n.handleIn.dy * cos,
          }
        : null,
      handleOut: n.handleOut
        ? {
            dx: n.handleOut.dx * cos - n.handleOut.dy * sin,
            dy: n.handleOut.dx * sin + n.handleOut.dy * cos,
          }
        : null,
    };
  });
}

/**
 * Remaps branch attachments deterministically after a point is inserted into the parent path.
 */
export function remapAttachmentOnParentInsert(
  attachment: ArrowBranchAttachment,
  splitSegIndex: number,
  splitT: number
): ArrowBranchAttachment {
  if (attachment.segmentIndex < splitSegIndex) {
    return attachment;
  }
  if (attachment.segmentIndex > splitSegIndex) {
    return {
      ...attachment,
      segmentIndex: attachment.segmentIndex + 1,
    };
  }
  if (attachment.t <= splitT) {
    return {
      ...attachment,
      segmentIndex: splitSegIndex,
      t: splitT > 1e-5 ? clampNumber(attachment.t / splitT, 0, 1) : 0,
    };
  }
  const rem = 1 - splitT;
  return {
    ...attachment,
    segmentIndex: splitSegIndex + 1,
    t: rem > 1e-5 ? clampNumber((attachment.t - splitT) / rem, 0, 1) : 1,
  };
}

/**
 * Remaps branch attachment after a node is deleted from parent path (re-projecting cleanly if needed).
 */
export function remapAttachmentOnParentDelete(
  attachment: ArrowBranchAttachment,
  deletedNodeIndex: number,
  oldAnchorPoint: Vec2,
  newParent: Pick<BoardArrow, 'nodes' | 'segments'>
): ArrowBranchAttachment {
  const maxSeg = Math.max(0, newParent.nodes.length - 2);
  if (deletedNodeIndex === 0) {
    if (attachment.segmentIndex === 0) {
      const hit = findClosestPointOnArrow(newParent, oldAnchorPoint.x, oldAnchorPoint.y);
      if (hit) {
        return { ...attachment, segmentIndex: hit.segmentIndex, t: hit.t };
      }
      return { ...attachment, segmentIndex: 0, t: 0 };
    }
    return {
      ...attachment,
      segmentIndex: clampNumber(attachment.segmentIndex - 1, 0, maxSeg),
    };
  }

  if (attachment.segmentIndex === deletedNodeIndex - 1 || attachment.segmentIndex === deletedNodeIndex) {
    const hit = findClosestPointOnArrow(newParent, oldAnchorPoint.x, oldAnchorPoint.y);
    if (hit) {
      return { ...attachment, segmentIndex: hit.segmentIndex, t: hit.t };
    }
    return {
      ...attachment,
      segmentIndex: clampNumber(deletedNodeIndex - 1, 0, maxSeg),
      t: 0.5,
    };
  }

  if (attachment.segmentIndex > deletedNodeIndex) {
    return {
      ...attachment,
      segmentIndex: clampNumber(attachment.segmentIndex - 1, 0, maxSeg),
    };
  }
  return attachment;
}
