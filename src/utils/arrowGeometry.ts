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
import {
  type RawTriangleInput,
  buildMaskedPolygonGeometry,
  buildSingleCoverageGeometryFromTriangles,
} from './strokeGeometry';

export interface BuiltArrowGeometries {
  shaftGeom: THREE.BufferGeometry | null;
  headFillGeom: THREE.BufferGeometry | null;
  headStrokeGeom: THREE.BufferGeometry | null;
  highlightGeom: THREE.BufferGeometry | null;
  hitGeom: THREE.BufferGeometry | null;
  outlinePts: Vec2[];
}

export interface ArrowMeshBuildOptions {
  opacity?: number;
  seed?: number;
  hazePadRatio?: number;
}

/**
 * Computes consistent control handle scale across camera zoom distances so nodes and
 * Bezier handles remain crisp from Close-Up (~4u) out to a 60x40 command wall (~60u+).
 */
export function computeArrowHandleScaleForDistance(distance: number): number {
  if (!Number.isFinite(distance) || distance <= 0) return 1;
  return Math.max(0.68, Math.min(2.2, distance / 17.5));
}

function makeVert(
  x: number,
  y: number,
  arc: number,
  across: number,
  u = arc,
  v = across * 0.5 + 0.5
): RawTriangleInput {
  return { x, y, u, v, arc, across };
}

/**
 * Emits a triangle enforcing strict +Z counter-clockwise (CCW) front-face winding.
 */
function appendRawTri(
  tris: RawTriangleInput[][],
  a: RawTriangleInput,
  b: RawTriangleInput,
  c: RawTriangleInput
): void {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (cross >= 0) {
    tris.push([a, b, c]);
  } else {
    tris.push([a, c, b]);
  }
}

function appendRawQuad(
  tris: RawTriangleInput[][],
  a: RawTriangleInput,
  b: RawTriangleInput,
  c: RawTriangleInput,
  d: RawTriangleInput
): void {
  appendRawTri(tris, a, c, b);
  appendRawTri(tris, c, d, b);
}

function appendRawDisc(
  tris: RawTriangleInput[][],
  cx: number,
  cy: number,
  radius: number,
  arcCenter: number,
  segments = 16,
  outerScale = 1
): void {
  const center = makeVert(cx, cy, arcCenter, 0, 0.5, 0.5);
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const p0 = makeVert(
      cx + Math.cos(a0) * radius,
      cy + Math.sin(a0) * radius,
      arcCenter + Math.cos(a0) * (radius / outerScale),
      outerScale
    );
    const p1 = makeVert(
      cx + Math.cos(a1) * radius,
      cy + Math.sin(a1) * radius,
      arcCenter + Math.cos(a1) * (radius / outerScale),
      outerScale
    );
    appendRawTri(tris, center, p0, p1);
  }
}

function appendRawCap(
  tris: RawTriangleInput[][],
  pt: Vec2,
  dirOutward: Vec2,
  halfW: number,
  cap: ArrowLineCap,
  arcAtPt: number,
  outerScale: number
): void {
  if (cap === 'butt') return;
  if (cap === 'square') {
    const nx = -dirOutward.y;
    const ny = dirOutward.x;
    const ex = pt.x + dirOutward.x * halfW;
    const ey = pt.y + dirOutward.y * halfW;
    const coreHw = halfW / outerScale;
    appendRawQuad(
      tris,
      makeVert(pt.x + nx * halfW, pt.y + ny * halfW, arcAtPt, outerScale),
      makeVert(ex + nx * halfW, ey + ny * halfW, arcAtPt + coreHw, outerScale),
      makeVert(pt.x - nx * halfW, pt.y - ny * halfW, arcAtPt, -outerScale),
      makeVert(ex - nx * halfW, ey - ny * halfW, arcAtPt + coreHw, -outerScale)
    );
    return;
  }

  const baseAngle = Math.atan2(dirOutward.y, dirOutward.x);
  const segs = 10;
  const center = makeVert(pt.x, pt.y, arcAtPt, 0);
  const coreHw = halfW / outerScale;
  for (let i = 0; i < segs; i++) {
    const t0 = -Math.PI / 2 + (i / segs) * Math.PI;
    const t1 = -Math.PI / 2 + ((i + 1) / segs) * Math.PI;
    const a0 = baseAngle + t0;
    const a1 = baseAngle + t1;
    appendRawTri(
      tris,
      center,
      makeVert(
        pt.x + Math.cos(a0) * halfW,
        pt.y + Math.sin(a0) * halfW,
        arcAtPt + Math.cos(t0) * coreHw,
        outerScale
      ),
      makeVert(
        pt.x + Math.cos(a1) * halfW,
        pt.y + Math.sin(a1) * halfW,
        arcAtPt + Math.cos(t1) * coreHw,
        outerScale
      )
    );
  }
}

function appendPolylineRibbonTris(
  tris: RawTriangleInput[][],
  rawPoints: ReadonlyArray<Vec2>,
  halfW: number,
  startCap: ArrowLineCap,
  endCap: ArrowLineCap,
  lineJoin: ArrowLineJoin,
  startArcOffset = 0,
  outerScale = 1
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
  const cumArc: number[] = [startArcOffset];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    const dy = pts[i + 1].y - pts[i].y;
    const l = Math.hypot(dx, dy) || 1;
    segDirs.push({ x: dx / l, y: dy / l });
    cumArc.push(cumArc[i] + l);
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dir = segDirs[i];
    const nx = -dir.y;
    const ny = dir.x;
    const arcA = cumArc[i];
    const arcB = cumArc[i + 1];

    appendRawQuad(
      tris,
      makeVert(a.x + nx * halfW, a.y + ny * halfW, arcA, outerScale),
      makeVert(b.x + nx * halfW, b.y + ny * halfW, arcB, outerScale),
      makeVert(a.x - nx * halfW, a.y - ny * halfW, arcA, -outerScale),
      makeVert(b.x - nx * halfW, b.y - ny * halfW, arcB, -outerScale)
    );

    if (i < pts.length - 2) {
      const joint = b;
      const nextDir = segDirs[i + 1];
      if (lineJoin === 'round') {
        appendRawDisc(tris, joint.x, joint.y, halfW, arcB, 10, outerScale);
      } else {
        const n1 = { x: -dir.y, y: dir.x };
        const n2 = { x: -nextDir.y, y: nextDir.x };
        const cross = dir.x * nextDir.y - dir.y * nextDir.x;
        const sign = cross >= 0 ? -1 : 1;
        const p1 = makeVert(
          joint.x + n1.x * halfW * sign,
          joint.y + n1.y * halfW * sign,
          arcB,
          sign * outerScale
        );
        const p2 = makeVert(
          joint.x + n2.x * halfW * sign,
          joint.y + n2.y * halfW * sign,
          arcB,
          sign * outerScale
        );
        appendRawTri(tris, makeVert(joint.x, joint.y, arcB, 0), p1, p2);

        if (lineJoin === 'miter') {
          const avgX = n1.x + n2.x;
          const avgY = n1.y + n2.y;
          const avgLen = Math.hypot(avgX, avgY);
          if (avgLen > 1e-4) {
            const mx = avgX / avgLen;
            const my = avgY / avgLen;
            const dot = mx * n1.x + my * n1.y;
            const miterLen = Math.abs(dot) > 0.35 ? Math.min(2.2, 1 / dot) * halfW : halfW * 2.2;
            const apex = makeVert(
              joint.x + mx * miterLen * sign,
              joint.y + my * miterLen * sign,
              arcB,
              sign * outerScale
            );
            appendRawTri(tris, p1, apex, p2);
          }
        }
      }
    }
  }

  appendRawCap(
    tris,
    pts[0],
    { x: -segDirs[0].x, y: -segDirs[0].y },
    halfW,
    startCap,
    cumArc[0],
    outerScale
  );
  appendRawCap(
    tris,
    pts[pts.length - 1],
    segDirs[segDirs.length - 1],
    halfW,
    endCap,
    cumArc[cumArc.length - 1],
    outerScale
  );
}

/**
 * Splits a polyline into dash runs while returning each run's exact continuous
 * cumulative `startArcOffset` (gaps advance arc length so grain NEVER resets!).
 */
function sampleDashedSubPaths(
  pts: ReadonlyArray<Vec2>,
  dashLen: number,
  gapLen: number
): Array<{ points: Vec2[]; startArcOffset: number }> {
  if (pts.length < 2) return [];
  const runs: Array<{ points: Vec2[]; startArcOffset: number }> = [];
  let inDash = true;
  let remaining = dashLen;
  let totalArc = 0;
  let current: Vec2[] = [{ ...pts[0] }];
  let currentStartArc = 0;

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
      const worldArcNow = totalArc + cursor;
      const pt = { x: a.x + ux * cursor, y: a.y + uy * cursor };
      if (inDash) current.push(pt);

      if (remaining <= 1e-6) {
        if (inDash) {
          if (current.length >= 2) {
            runs.push({ points: current, startArcOffset: currentStartArc });
          }
          current = [];
          inDash = false;
          remaining = gapLen;
        } else {
          inDash = true;
          remaining = dashLen;
          current = [pt];
          currentStartArc = worldArcNow;
        }
      }
    }
    totalArc += segLen;
  }

  if (inDash && current.length >= 2) {
    runs.push({ points: current, startArcOffset: currentStartArc });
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

function appendArrowheadTris(
  fillTris: RawTriangleInput[][],
  openPolylines: Array<{ points: Vec2[]; arcOffset: number }>,
  tip: Vec2,
  dir: Vec2,
  style: ArrowheadStyle,
  strokeWidth: number,
  arrowheadSize: number,
  arcOffset: number
): void {
  if (style === 'none') return;

  const { headLen, headHalfW } = computeArrowheadMetrics(
    style,
    strokeWidth,
    arrowheadSize
  );
  const nx = -dir.y;
  const ny = dir.x;

  const localV = (x: number, y: number) =>
    makeVert(x, y, arcOffset + (x - tip.x) * dir.x + (y - tip.y) * dir.y, 0.25);

  switch (style) {
    case 'triangle': {
      const baseX = tip.x - dir.x * headLen;
      const baseY = tip.y - dir.y * headLen;
      appendRawTri(
        fillTris,
        localV(tip.x, tip.y),
        localV(baseX + nx * headHalfW, baseY + ny * headHalfW),
        localV(baseX - nx * headHalfW, baseY - ny * headHalfW)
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
      appendRawTri(
        fillTris,
        localV(tip.x, tip.y),
        localV(wingBaseX + nx * headHalfW, wingBaseY + ny * headHalfW),
        localV(notchX, notchY)
      );
      appendRawTri(
        fillTris,
        localV(tip.x, tip.y),
        localV(notchX, notchY),
        localV(wingBaseX - nx * headHalfW, wingBaseY - ny * headHalfW)
      );
      break;
    }

    case 'open': {
      const wingBaseX = tip.x - dir.x * headLen * 0.95;
      const wingBaseY = tip.y - dir.y * headLen * 0.95;
      openPolylines.push({
        points: [
          { x: wingBaseX + nx * headHalfW, y: wingBaseY + ny * headHalfW },
          { x: tip.x, y: tip.y },
          { x: wingBaseX - nx * headHalfW, y: wingBaseY - ny * headHalfW },
        ],
        arcOffset,
      });
      break;
    }

    case 'diamond': {
      const dLen = headLen * 1.05;
      const half = Math.max(headHalfW * 0.85, strokeWidth * 1.15);
      const midX = tip.x - dir.x * (dLen * 0.5);
      const midY = tip.y - dir.y * (dLen * 0.5);
      const tailX = tip.x - dir.x * dLen;
      const tailY = tip.y - dir.y * dLen;
      appendRawTri(
        fillTris,
        localV(tip.x, tip.y),
        localV(midX + nx * half, midY + ny * half),
        localV(tailX, tailY)
      );
      appendRawTri(
        fillTris,
        localV(tip.x, tip.y),
        localV(tailX, tailY),
        localV(midX - nx * half, midY - ny * half)
      );
      break;
    }

    case 'circle': {
      const radius = headLen * 0.38;
      appendRawDisc(
        fillTris,
        tip.x - dir.x * radius,
        tip.y - dir.y * radius,
        radius,
        arcOffset,
        16,
        1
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
      appendRawQuad(
        fillTris,
        localV(pA.x + dir.x * barThick * 0.5, pA.y + dir.y * barThick * 0.5),
        localV(pA.x - dir.x * barThick * 0.5, pA.y - dir.y * barThick * 0.5),
        localV(pB.x + dir.x * barThick * 0.5, pB.y + dir.y * barThick * 0.5),
        localV(pB.x - dir.x * barThick * 0.5, pB.y - dir.y * barThick * 0.5)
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

function buildSimplePositionGeom(tris: RawTriangleInput[][]): THREE.BufferGeometry | null {
  if (tris.length === 0) return null;
  const pos = new Float32Array(tris.length * 9);
  let k = 0;
  for (const t of tris) {
    for (let i = 0; i < 3; i++) {
      pos[k++] = t[i].x;
      pos[k++] = t[i].y;
      pos[k++] = 0;
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generates mutually disjoint single-coverage +Z CCW BufferGeometries for any editable arrow path,
 * sharing the exact stroke-local coordinate & overlap-elimination pipeline used by freehand strokes.
 * Guarantees zero double-blending across shaft joins, caps, dashed gaps, open heads, and filled heads.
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
  >,
  options: ArrowMeshBuildOptions = {}
): BuiltArrowGeometries {
  const opacity = Number.isFinite(options.opacity) ? options.opacity! : 1;
  const seed = Number.isFinite(options.seed) ? options.seed! : 0;
  const hazePadRatio = Math.max(0, Number.isFinite(options.hazePadRatio) ? options.hazePadRatio! : 0);
  const outerScale = 1 + hazePadRatio;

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
  let totalRawArc = 0;
  for (let i = 1; i < rawPolyline.length; i++) {
    totalRawArc += Math.hypot(
      rawPolyline[i].x - rawPolyline[i - 1].x,
      rawPolyline[i].y - rawPolyline[i - 1].y
    );
  }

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

  const coreHalfW = Math.max(0.012, arrow.strokeWidth * 0.5);
  const halfW = coreHalfW * outerScale;
  const startCap: ArrowLineCap = arrow.startHead === 'none' ? arrow.lineCap : 'butt';
  const endCap: ArrowLineCap = arrow.endHead === 'none' ? arrow.lineCap : 'butt';
  const shaftTris: RawTriangleInput[][] = [];

  if (arrow.dashStyle === 'solid') {
    appendPolylineRibbonTris(
      shaftTris,
      shaftPolyline,
      halfW,
      startCap,
      endCap,
      arrow.lineJoin,
      trimStart,
      outerScale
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
      appendPolylineRibbonTris(
        shaftTris,
        subRuns[idx].points,
        halfW,
        sCap,
        eCap,
        arrow.lineJoin,
        trimStart + subRuns[idx].startArcOffset,
        outerScale
      );
    }
  }

  // Arrowheads: start, end & intermediates
  const headFillTris: RawTriangleInput[][] = [];
  const openPolylines: Array<{ points: Vec2[]; arcOffset: number }> = [];

  const firstPt = rawPolyline[0];
  const lastPt = rawPolyline[rawPolyline.length - 1];

  appendArrowheadTris(
    headFillTris,
    openPolylines,
    firstPt,
    { x: -startTangent.x, y: -startTangent.y },
    arrow.startHead,
    arrow.strokeWidth,
    arrow.arrowheadSize,
    0
  );
  appendArrowheadTris(
    headFillTris,
    openPolylines,
    lastPt,
    endTangent,
    arrow.endHead,
    arrow.strokeWidth,
    arrow.arrowheadSize,
    totalRawArc
  );

  if (arrow.intermediateHead !== 'none') {
    for (let jfIdx = 0; jfIdx < jointFrames.length; jfIdx++) {
      const frame = jointFrames[jfIdx];
      appendArrowheadTris(
        headFillTris,
        openPolylines,
        frame.point,
        frame.tangent,
        arrow.intermediateHead,
        arrow.strokeWidth * 0.9,
        arrow.arrowheadSize * 0.88,
        ((jfIdx + 1) / (jointFrames.length + 1)) * totalRawArc
      );
    }
  }

  const openTris: RawTriangleInput[][] = [];
  for (const poly of openPolylines) {
    appendPolylineRibbonTris(
      openTris,
      poly.points,
      Math.max(0.015, coreHalfW * 0.98) * outerScale,
      'round',
      'round',
      'miter',
      poly.arcOffset,
      outerScale
    );
  }

  // Make headFill, headStroke, and shaft strictly single-coverage & mutually disjoint!
  const toTuples = (list: RawTriangleInput[][]) =>
    list as Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]>;

  const headFillGeom = buildSingleCoverageGeometryFromTriangles(
    toTuples(headFillTris),
    opacity,
    seed,
    arrow.strokeWidth
  ).geometry;

  const headFillRaw = toTuples(headFillTris);
  const openRaw = toTuples(openTris);
  const headStrokeGeom = buildMaskedPolygonGeometry(
    openRaw,
    headFillRaw,
    opacity,
    seed,
    arrow.strokeWidth
  );
  const openDeduped = headStrokeGeom
    ? extractRawTrisFromGeom(headStrokeGeom)
    : [];
  const headStrokeFinal = openDeduped.length > 0
    ? buildSingleCoverageGeometryFromTriangles(openDeduped, opacity, seed, arrow.strokeWidth).geometry
    : null;
  headStrokeGeom?.dispose();

  const shaftDedupedGeom = buildSingleCoverageGeometryFromTriangles(
    toTuples(shaftTris),
    opacity,
    seed,
    arrow.strokeWidth
  ).geometry;
  const shaftRawClean = shaftDedupedGeom ? extractRawTrisFromGeom(shaftDedupedGeom) : [];
  shaftDedupedGeom?.dispose();

  const headMask = [...headFillRaw, ...openRaw];
  const shaftGeom = buildMaskedPolygonGeometry(
    shaftRawClean,
    headMask,
    opacity,
    seed,
    arrow.strokeWidth
  );

  // Selection/hover halo ribbon & clean unpadded hit tube (unchanged!)
  const highlightTris: RawTriangleInput[][] = [];
  appendPolylineRibbonTris(
    highlightTris,
    shaftPolyline,
    coreHalfW + 0.045,
    startCap,
    endCap,
    arrow.lineJoin
  );

  const hitTris: RawTriangleInput[][] = [];
  appendPolylineRibbonTris(
    hitTris,
    rawPolyline,
    Math.max(0.2, coreHalfW * 3.0),
    'round',
    'round',
    'round'
  );

  return {
    shaftGeom,
    headFillGeom,
    headStrokeGeom: headStrokeFinal,
    highlightGeom: buildSimplePositionGeom(highlightTris),
    hitGeom: buildSimplePositionGeom(hitTris),
    outlinePts: rawPolyline,
  };
}

function extractRawTrisFromGeom(
  geom: THREE.BufferGeometry
): Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]> {
  const pos = geom.getAttribute('position');
  const uv = geom.getAttribute('uv');
  const coord = geom.getAttribute('aStrokeCoord');
  const idx = geom.getIndex();
  const n = idx ? idx.count : pos.count;
  const out: Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]> = [];
  const read = (vi: number): RawTriangleInput => ({
    x: pos.getX(vi),
    y: pos.getY(vi),
    u: uv ? uv.getX(vi) : 0,
    v: uv ? uv.getY(vi) : 0,
    arc: coord ? coord.getX(vi) : 0,
    across: coord ? coord.getY(vi) : 0,
  });
  for (let i = 0; i < n; i += 3) {
    out.push([
      read(idx ? idx.getX(i) : i),
      read(idx ? idx.getX(i + 1) : i + 1),
      read(idx ? idx.getX(i + 2) : i + 2),
    ]);
  }
  return out;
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
