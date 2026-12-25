import * as THREE from 'three';
import {
  type ArrowDashStyle,
  type ArrowLineCap,
  type ArrowLineJoin,
  type ArrowPathNode,
  type ArrowSegmentSpec,
  type ArrowheadStyle,
  type BoardArrow,
} from '../types/arrow';
import {
  sampleFullArrowPath,
  type Vec2,
} from './arrowPath';

export interface BuiltArrowGeometries {
  shaftGeom: THREE.BufferGeometry | null;
  headFillGeom: THREE.BufferGeometry | null;
  headStrokeGeom: THREE.BufferGeometry | null;
  highlightGeom: THREE.BufferGeometry | null;
  hitGeom: THREE.BufferGeometry | null;
  outlinePts: Vec2[];
}

/**
 * Computes consistent control handle scale across camera zoom distances so nodes and
 * Bezier handles remain crisp from Close-Up (~4u) out to a 60x40 command wall (~60u+).
 */
export function computeArrowHandleScaleForDistance(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return 1;
  return Math.max(0.68, Math.min(2.2, distance / 17.5));
}

/**
 * Emits a triangle enforcing strict +Z counter-clockwise (CCW) front-face winding so WebGL
 * never culls quads, caps, bevels, miter wedges, or arrowheads under FrontSide rendering.
 */
function appendTriangle(
  positions: number[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): void {
  const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (cross >= 0) {
    positions.push(ax, ay, 0, bx, by, 0, cx, cy, 0);
  } else {
    positions.push(ax, ay, 0, cx, cy, 0, bx, by, 0);
  }
}

function appendQuad(
  positions: number[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): void {
  appendTriangle(positions, ax, ay, cx, cy, bx, by);
  appendTriangle(positions, cx, cy, dx, dy, bx, by);
}

function appendDisc(
  positions: number[],
  cx: number,
  cy: number,
  radius: number,
  segments = 16
): void {
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    appendTriangle(
      positions,
      cx,
      cy,
      cx + Math.cos(a0) * radius,
      cy + Math.sin(a0) * radius,
      cx + Math.cos(a1) * radius,
      cy + Math.sin(a1) * radius
    );
  }
}

function appendCap(
  positions: number[],
  pt: Vec2,
  dirOutward: Vec2,
  halfW: number,
  cap: ArrowLineCap
): void {
  if (cap === 'butt') return;
  if (cap === 'square') {
    const nx = -dirOutward.y;
    const ny = dirOutward.x;
    const ex = pt.x + dirOutward.x * halfW;
    const ey = pt.y + dirOutward.y * halfW;
    appendQuad(
      positions,
      pt.x + nx * halfW,
      pt.y + ny * halfW,
      ex + nx * halfW,
      ey + ny * halfW,
      pt.x - nx * halfW,
      pt.y - ny * halfW,
      ex - nx * halfW,
      ey - ny * halfW
    );
    return;
  }

  const baseAngle = Math.atan2(dirOutward.y, dirOutward.x);
  const segs = 10;
  for (let i = 0; i < segs; i++) {
    const a0 = baseAngle - Math.PI / 2 + (i / segs) * Math.PI;
    const a1 = baseAngle - Math.PI / 2 + ((i + 1) / segs) * Math.PI;
    appendTriangle(
      positions,
      pt.x,
      pt.y,
      pt.x + Math.cos(a0) * halfW,
      pt.y + Math.sin(a0) * halfW,
      pt.x + Math.cos(a1) * halfW,
      pt.y + Math.sin(a1) * halfW
    );
  }
}

function appendPolylineRibbon(
  positions: number[],
  rawPoints: ReadonlyArray<Vec2>,
  halfW: number,
  startCap: ArrowLineCap,
  endCap: ArrowLineCap,
  lineJoin: ArrowLineJoin
): void {
  const pts: Vec2[] = [];
  for (const p of rawPoints) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) {
      pts.push(p);
    }
  }
  if (pts.length < 2) return;

  const segDirs: Vec2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    const dy = pts[i + 1].y - pts[i].y;
    const l = Math.hypot(dx, dy) || 1;
    segDirs.push({ x: dx / l, y: dy / l });
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dir = segDirs[i];
    const nx = -dir.y;
    const ny = dir.x;
    appendQuad(
      positions,
      a.x + nx * halfW,
      a.y + ny * halfW,
      b.x + nx * halfW,
      b.y + ny * halfW,
      a.x - nx * halfW,
      a.y - ny * halfW,
      b.x - nx * halfW,
      b.y - ny * halfW
    );

    if (i < pts.length - 2) {
      const joint = b;
      const nextDir = segDirs[i + 1];
      if (lineJoin === 'round') {
        appendDisc(positions, joint.x, joint.y, halfW, 10);
      } else {
        const n1 = { x: -dir.y, y: dir.x };
        const n2 = { x: -nextDir.y, y: nextDir.x };
        const cross = dir.x * nextDir.y - dir.y * nextDir.x;
        const sign = cross >= 0 ? -1 : 1;
        const p1 = { x: joint.x + n1.x * halfW * sign, y: joint.y + n1.y * halfW * sign };
        const p2 = { x: joint.x + n2.x * halfW * sign, y: joint.y + n2.y * halfW * sign };
        appendTriangle(positions, joint.x, joint.y, p1.x, p1.y, p2.x, p2.y);

        if (lineJoin === 'miter') {
          const avgX = n1.x + n2.x;
          const avgY = n1.y + n2.y;
          const avgLen = Math.hypot(avgX, avgY);
          if (avgLen > 1e-4) {
            const mx = avgX / avgLen;
            const my = avgY / avgLen;
            const dot = mx * n1.x + my * n1.y;
            const miterLen = Math.abs(dot) > 0.35 ? Math.min(2.2, 1 / dot) * halfW : halfW * 2.2;
            const apex = { x: joint.x + mx * miterLen * sign, y: joint.y + my * miterLen * sign };
            appendTriangle(positions, p1.x, p1.y, apex.x, apex.y, p2.x, p2.y);
          }
        }
      }
    }
  }

  appendCap(
    positions,
    pts[0],
    { x: -segDirs[0].x, y: -segDirs[0].y },
    halfW,
    startCap
  );
  appendCap(
    positions,
    pts[pts.length - 1],
    segDirs[segDirs.length - 1],
    halfW,
    endCap
  );
}

function sampleDashedSubPaths(
  pts: ReadonlyArray<Vec2>,
  dashLen: number,
  gapLen: number
): Vec2[][] {
  if (pts.length < 2) return [];
  const runs: Vec2[][] = [];
  let inDash = true;
  let remaining = dashLen;
  let current: Vec2[] = [{ ...pts[0] }];

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1e-6) continue;
    const ux = dx / segLen;
    const uy = dy / segLen;
    let cursor = 0;

    while (cursor < segLen - 1e-6) {
      const step = Math.min(remaining, segLen - cursor);
      cursor += step;
      remaining -= step;
      const pt = { x: a.x + ux * cursor, y: a.y + uy * cursor };
      if (inDash) current.push(pt);

      if (remaining <= 1e-6) {
        if (inDash) {
          if (current.length >= 2) runs.push(current);
          current = [];
          inDash = false;
          remaining = gapLen;
        } else {
          inDash = true;
          remaining = dashLen;
          current = [pt];
        }
      }
    }
  }

  if (inDash && current.length >= 2) {
    runs.push(current);
  }
  return runs;
}

export function computeArrowheadMetrics(
  style: ArrowheadStyle,
  strokeWidth: number,
  arrowheadSize: number
): { headLen: number; headHalfW: number; shaftTrim: number } {
  if (style === 'none') {
    return { headLen: 0, headHalfW: 0, shaftTrim: 0 };
  }
  const headLen = Math.max(0.18, strokeWidth * 4.2 * arrowheadSize);
  const headHalfW = Math.max(strokeWidth * 1.25, headLen * 0.58);
  let shaftTrim = 0;
  switch (style) {
    case 'triangle':
      shaftTrim = headLen * 0.78;
      break;
    case 'stealth':
      shaftTrim = headLen * 0.68;
      break;
    case 'open':
      shaftTrim = Math.min(headLen * 0.35, strokeWidth * 0.6);
      break;
    case 'diamond':
      shaftTrim = headLen * 0.62;
      break;
    case 'circle':
      shaftTrim = headLen * 0.42;
      break;
    case 'bar':
      shaftTrim = Math.max(strokeWidth * 0.32, 0.015);
      break;
  }
  return { headLen, headHalfW, shaftTrim };
}

function appendArrowhead(
  fillPositions: number[],
  openPolylines: Vec2[][],
  tip: Vec2,
  dir: Vec2,
  style: ArrowheadStyle,
  strokeWidth: number,
  arrowheadSize: number
): void {
  if (style === 'none') return;

  const { headLen, headHalfW } = computeArrowheadMetrics(
    style,
    strokeWidth,
    arrowheadSize
  );
  const nx = -dir.y;
  const ny = dir.x;

  switch (style) {
    case 'triangle': {
      const baseX = tip.x - dir.x * headLen;
      const baseY = tip.y - dir.y * headLen;
      appendTriangle(
        fillPositions,
        tip.x,
        tip.y,
        baseX + nx * headHalfW,
        baseY + ny * headHalfW,
        baseX - nx * headHalfW,
        baseY - ny * headHalfW
      );
      break;
    }

    case 'stealth': {
      const wingLen = headLen * 1.12;
      const notchLen = headLen * 0.72;
      const wingBaseX = tip.x - dir.x * wingLen;
      const wingBaseY = tip.y - dir.y * wingLen;
      const notchX = tip.x - dir.x * notchLen;
      const notchY = tip.y - dir.y * notchLen;
      appendTriangle(
        fillPositions,
        tip.x,
        tip.y,
        wingBaseX + nx * headHalfW,
        wingBaseY + ny * headHalfW,
        notchX,
        notchY
      );
      appendTriangle(
        fillPositions,
        tip.x,
        tip.y,
        notchX,
        notchY,
        wingBaseX - nx * headHalfW,
        wingBaseY - ny * headHalfW
      );
      break;
    }

    case 'open': {
      const wingBaseX = tip.x - dir.x * headLen * 0.95;
      const wingBaseY = tip.y - dir.y * headLen * 0.95;
      openPolylines.push([
        { x: wingBaseX + nx * headHalfW, y: wingBaseY + ny * headHalfW },
        { x: tip.x, y: tip.y },
        { x: wingBaseX - nx * headHalfW, y: wingBaseY - ny * headHalfW },
      ]);
      break;
    }

    case 'diamond': {
      const dLen = headLen * 1.05;
      const half = Math.max(headHalfW * 0.85, strokeWidth * 1.15);
      const midX = tip.x - dir.x * (dLen * 0.5);
      const midY = tip.y - dir.y * (dLen * 0.5);
      const tailX = tip.x - dir.x * dLen;
      const tailY = tip.y - dir.y * dLen;
      appendTriangle(
        fillPositions,
        tip.x,
        tip.y,
        midX + nx * half,
        midY + ny * half,
        tailX,
        tailY
      );
      appendTriangle(
        fillPositions,
        tip.x,
        tip.y,
        tailX,
        tailY,
        midX - nx * half,
        midY - ny * half
      );
      break;
    }

    case 'circle': {
      const radius = headLen * 0.38;
      appendDisc(
        fillPositions,
        tip.x - dir.x * radius,
        tip.y - dir.y * radius,
        radius,
        16
      );
      break;
    }

    case 'bar': {
      const barHalf = headHalfW * 1.05;
      const barThick = Math.max(strokeWidth * 0.65, 0.03);
      const cx = tip.x - dir.x * (barThick * 0.5);
      const cy = tip.y - dir.y * (barThick * 0.5);
      const pA = { x: cx + nx * barHalf, y: cy + ny * barHalf };
      const pB = { x: cx - nx * barHalf, y: cy - ny * barHalf };
      appendQuad(
        fillPositions,
        pA.x + dir.x * barThick * 0.5,
        pA.y + dir.y * barThick * 0.5,
        pA.x - dir.x * barThick * 0.5,
        pA.y - dir.y * barThick * 0.5,
        pB.x + dir.x * barThick * 0.5,
        pB.y + dir.y * barThick * 0.5,
        pB.x - dir.x * barThick * 0.5,
        pB.y - dir.y * barThick * 0.5
      );
      break;
    }
  }
}

export function trimPolylineEndsForHeads(
  pts: ReadonlyArray<Vec2>,
  rawTrimStart: number,
  rawTrimEnd: number
): Vec2[] {
  if (pts.length < 2) return [...pts];
  const copy = pts.map((p) => ({ ...p }));

  let totalLen = 0;
  for (let i = 0; i < copy.length - 1; i++) {
    totalLen += Math.hypot(copy[i + 1].x - copy[i].x, copy[i + 1].y - copy[i].y);
  }
  if (totalLen < 1e-6) return copy;

  let trimStartDist = Math.max(0, rawTrimStart);
  let trimEndDist = Math.max(0, rawTrimEnd);
  const sumTrim = trimStartDist + trimEndDist;
  if (sumTrim > totalLen * 0.72) {
    const scale = (totalLen * 0.72) / sumTrim;
    trimStartDist *= scale;
    trimEndDist *= scale;
  }

  if (trimStartDist > 0) {
    let rem = trimStartDist;
    while (copy.length >= 2 && rem > 0) {
      const d = Math.hypot(copy[1].x - copy[0].x, copy[1].y - copy[0].y);
      if (d <= rem && copy.length > 2) {
        rem -= d;
        copy.shift();
      } else if (d > 1e-6) {
        const take = Math.min(rem, d * 0.8);
        const u = take / d;
        copy[0] = {
          x: copy[0].x + (copy[1].x - copy[0].x) * u,
          y: copy[0].y + (copy[1].y - copy[0].y) * u,
        };
        break;
      } else {
        break;
      }
    }
  }

  if (trimEndDist > 0 && copy.length >= 2) {
    let rem = trimEndDist;
    while (copy.length >= 2 && rem > 0) {
      const n = copy.length;
      const d = Math.hypot(copy[n - 1].x - copy[n - 2].x, copy[n - 1].y - copy[n - 2].y);
      if (d <= rem && copy.length > 2) {
        rem -= d;
        copy.pop();
      } else if (d > 1e-6) {
        const take = Math.min(rem, d * 0.8);
        const u = take / d;
        copy[n - 1] = {
          x: copy[n - 1].x - (copy[n - 1].x - copy[n - 2].x) * u,
          y: copy[n - 1].y - (copy[n - 1].y - copy[n - 2].y) * u,
        };
        break;
      } else {
        break;
      }
    }
  }

  return copy;
}

function buildBufferFromPositions(positions: number[]): THREE.BufferGeometry | null {
  if (positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generates crisp single-batch +Z CCW BufferGeometries for any editable arrow path,
 * supporting curved Bezier paths, elbows, dashes, caps/joins, and all 7 arrowhead styles.
 */
export function buildArrowMeshData(
  arrow: Pick<
    BoardArrow,
    | 'nodes'
    | 'segments'
    | 'strokeWidth'
    | 'dashStyle'
    | 'lineCap'
    | 'lineJoin'
    | 'startHead'
    | 'endHead'
    | 'intermediateHead'
    | 'arrowheadSize'
  >
): BuiltArrowGeometries {
  const { samples, startTangent, endTangent, jointFrames } = sampleFullArrowPath(
    arrow.nodes,
    arrow.segments,
    26
  );

  if (samples.length < 2) {
    return {
      shaftGeom: null,
      headFillGeom: null,
      headStrokeGeom: null,
      highlightGeom: null,
      hitGeom: null,
      outlinePts: [],
    };
  }

  const rawPolyline: Vec2[] = samples.map((s) => ({ x: s.x, y: s.y }));
  const trimStart = computeArrowheadMetrics(
    arrow.startHead,
    arrow.strokeWidth,
    arrow.arrowheadSize
  ).shaftTrim;
  const trimEnd = computeArrowheadMetrics(
    arrow.endHead,
    arrow.strokeWidth,
    arrow.arrowheadSize
  ).shaftTrim;
  const shaftPolyline = trimPolylineEndsForHeads(rawPolyline, trimStart, trimEnd);

  const halfW = Math.max(0.012, arrow.strokeWidth * 0.5);
  const startCap: ArrowLineCap = arrow.startHead === 'none' ? arrow.lineCap : 'butt';
  const endCap: ArrowLineCap = arrow.endHead === 'none' ? arrow.lineCap : 'butt';
  const shaftPositions: number[] = [];

  if (arrow.dashStyle === 'solid') {
    appendPolylineRibbon(
      shaftPositions,
      shaftPolyline,
      halfW,
      startCap,
      endCap,
      arrow.lineJoin
    );
  } else {
    const dashLen =
      arrow.dashStyle === 'dotted' ? arrow.strokeWidth * 1.15 : arrow.strokeWidth * 2.8;
    const gapLen =
      arrow.dashStyle === 'dotted' ? arrow.strokeWidth * 1.55 : arrow.strokeWidth * 1.75;
    const subRuns = sampleDashedSubPaths(shaftPolyline, dashLen, gapLen);
    const dashCap: ArrowLineCap =
      arrow.dashStyle === 'dotted' && arrow.lineCap === 'butt' ? 'round' : arrow.lineCap;
    for (let idx = 0; idx < subRuns.length; idx++) {
      const sCap = idx === 0 && arrow.startHead !== 'none' ? 'butt' : dashCap;
      const eCap = idx === subRuns.length - 1 && arrow.endHead !== 'none' ? 'butt' : dashCap;
      appendPolylineRibbon(
        shaftPositions,
        subRuns[idx],
        halfW,
        sCap,
        eCap,
        arrow.lineJoin
      );
    }
  }

  // Arrowheads: start (pointing outward -startTangent), end (pointing outward +endTangent), & intermediates
  const headFillPositions: number[] = [];
  const openPolylines: Vec2[][] = [];

  const firstPt = rawPolyline[0];
  const lastPt = rawPolyline[rawPolyline.length - 1];

  appendArrowhead(
    headFillPositions,
    openPolylines,
    firstPt,
    { x: -startTangent.x, y: -startTangent.y },
    arrow.startHead,
    arrow.strokeWidth,
    arrow.arrowheadSize
  );
  appendArrowhead(
    headFillPositions,
    openPolylines,
    lastPt,
    endTangent,
    arrow.endHead,
    arrow.strokeWidth,
    arrow.arrowheadSize
  );

  if (arrow.intermediateHead !== 'none') {
    for (const frame of jointFrames) {
      appendArrowhead(
        headFillPositions,
        openPolylines,
        frame.point,
        frame.tangent,
        arrow.intermediateHead,
        arrow.strokeWidth * 0.9,
        arrow.arrowheadSize * 0.88
      );
    }
  }

  const openPositions: number[] = [];
  for (const poly of openPolylines) {
    appendPolylineRibbon(
      openPositions,
      poly,
      Math.max(0.015, halfW * 0.98),
      'round',
      'round',
      'miter'
    );
  }

  // Wide subtle selection/hover halo ribbon placed BEHIND shaft so selected arrows look continuous & bold
  const highlightPositions: number[] = [];
  appendPolylineRibbon(
    highlightPositions,
    shaftPolyline,
    halfW + 0.045,
    startCap,
    endCap,
    arrow.lineJoin
  );

  // Generous invisible pointer hit ribbon wrapping the full curve/elbow accurately
  const hitPositions: number[] = [];
  appendPolylineRibbon(
    hitPositions,
    rawPolyline,
    Math.max(0.2, halfW * 3.0),
    'round',
    'round',
    'round'
  );

  return {
    shaftGeom: buildBufferFromPositions(shaftPositions),
    headFillGeom: buildBufferFromPositions(headFillPositions),
    headStrokeGeom: buildBufferFromPositions(openPositions),
    highlightGeom: buildBufferFromPositions(highlightPositions),
    hitGeom: buildBufferFromPositions(hitPositions),
    outlinePts: rawPolyline,
  };
}

export function buildArrowSegmentsOutlineGeometry(
  nodes: ReadonlyArray<ArrowPathNode>,
  segments: ReadonlyArray<ArrowSegmentSpec>
): THREE.BufferGeometry {
  const { samples } = sampleFullArrowPath(nodes, segments, 24);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < samples.length - 1; i++) {
    pts.push(new THREE.Vector3(samples[i].x, samples[i].y, 0));
    pts.push(new THREE.Vector3(samples[i + 1].x, samples[i + 1].y, 0));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

export function computeArrowHeadPreviewSvg(
  style: ArrowheadStyle,
  color = '#2B2118'
): { pathD: string; filled: boolean } {
  switch (style) {
    case 'triangle':
      return { pathD: 'M18 12 L7 6 L7 18 Z', filled: true };
    case 'stealth':
      return { pathD: 'M19 12 L6 5.5 L10 12 L6 18.5 Z', filled: true };
    case 'open':
      return { pathD: 'M8 6 L17 12 L8 18', filled: false };
    case 'diamond':
      return { pathD: 'M19 12 L13 7 L7 12 L13 17 Z', filled: true };
    case 'circle':
      return { pathD: 'M12 7 A5 5 0 1 0 12 17 A5 5 0 1 0 12 7 Z', filled: true };
    case 'bar':
      return { pathD: 'M15 6 L15 18', filled: false };
    case 'none':
      return { pathD: color ? 'M4 12 L20 12' : 'M4 12 L20 12', filled: false };
  }
}

export function computeDashAndCapsNote(dash: ArrowDashStyle): string {
  return dash;
}
