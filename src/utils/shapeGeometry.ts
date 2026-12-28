import * as THREE from 'three';
import {
  BUILT_IN_SHAPES,
  type BuiltInShapeKind,
  type ShapeStrokeDash,
  getShapeDefinition,
} from '../types/shape';
import {
  type RawTriangleInput,
  buildMaskedPolygonGeometry,
  buildSingleCoverageGeometryFromTriangles,
} from './strokeGeometry';

export interface ShapePathSpec {
  /** Closed contour for fill & closed-border rendering (normalized XY centered around 0,0) */
  fillLoop: THREE.Vector2[] | null;
  /** Polyline(s) for stroke rendering */
  strokePolylines: Array<{ points: THREE.Vector2[]; closed: boolean }>;
  /** Solid filled triangle/polygon arrowheads */
  arrowheadPolygons: THREE.Vector2[][];
}

export interface BuiltShapeGeometries {
  fillGeom: THREE.BufferGeometry | null;
  strokeGeom: THREE.BufferGeometry | null;
  arrowheadGeom: THREE.BufferGeometry | null;
  outlineLoopGeom: THREE.BufferGeometry;
}

function sampleCircleArc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  startRad: number,
  endRad: number,
  segments: number
): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = startRad + (endRad - startRad) * t;
    pts.push(new THREE.Vector2(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry));
  }
  return pts;
}

function buildRoundedRectPoints(
  hw: number,
  hh: number,
  radius: number
): THREE.Vector2[] {
  const r = Math.max(0, Math.min(hw * 0.92, hh * 0.92, radius));
  if (r < 0.005) {
    return [
      new THREE.Vector2(-hw, hh),
      new THREE.Vector2(hw, hh),
      new THREE.Vector2(hw, -hh),
      new THREE.Vector2(-hw, -hh),
    ];
  }
  const segs = 8;
  return [
    ...sampleCircleArc(hw - r, hh - r, r, r, Math.PI / 2, 0, segs),
    ...sampleCircleArc(hw - r, -hh + r, r, r, 0, -Math.PI / 2, segs),
    ...sampleCircleArc(-hw + r, -hh + r, r, r, -Math.PI / 2, -Math.PI, segs),
    ...sampleCircleArc(-hw + r, hh - r, r, r, Math.PI, Math.PI / 2, segs),
  ];
}

function buildRegularPolygonPoints(
  hw: number,
  hh: number,
  sides: number,
  startAngleRad = Math.PI / 2
): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < sides; i++) {
    const a = startAngleRad - (i * Math.PI * 2) / sides;
    pts.push(new THREE.Vector2(Math.cos(a) * hw, Math.sin(a) * hh));
  }
  return pts;
}

function buildStarPoints(
  hw: number,
  hh: number,
  pointsCount: number,
  innerRatio: number
): THREE.Vector2[] {
  const total = pointsCount * 2;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < total; i++) {
    const a = Math.PI / 2 - (i * Math.PI * 2) / total;
    const scale = i % 2 === 0 ? 1 : innerRatio;
    pts.push(new THREE.Vector2(Math.cos(a) * hw * scale, Math.sin(a) * hh * scale));
  }
  return pts;
}

function buildSpeechBubblePoints(
  hw: number,
  hh: number,
  cornerRatio: number
): THREE.Vector2[] {
  const tailH = Math.min(hh * 0.42, Math.max(0.18, hh * 0.28));
  const bodyTop = hh;
  const bodyBot = -hh + tailH;
  const bodyHalfH = (bodyTop - bodyBot) / 2;
  const r = Math.max(0.04, Math.min(hw * 0.45, bodyHalfH * 0.85, Math.min(hw, bodyHalfH) * cornerRatio));
  const segs = 6;

  const tailTipX = -hw * 0.48;
  const tailTipY = -hh;
  const tailLeftX = -hw * 0.45;
  const tailRightX = -hw * 0.12;

  return [
    ...sampleCircleArc(hw - r, bodyTop - r, r, r, Math.PI / 2, 0, segs),
    ...sampleCircleArc(hw - r, bodyBot + r, r, r, 0, -Math.PI / 2, segs),
    new THREE.Vector2(tailRightX, bodyBot),
    new THREE.Vector2(tailTipX, tailTipY),
    new THREE.Vector2(tailLeftX, bodyBot),
    ...sampleCircleArc(-hw + r, bodyBot + r, r, r, -Math.PI / 2, -Math.PI, segs),
    ...sampleCircleArc(-hw + r, bodyTop - r, r, r, Math.PI, Math.PI / 2, segs),
  ];
}

/**
 * Computes exact 2D local geometry contours for all 20 built-in geometric shapes.
 */
export function computeBuiltInShapePaths(
  kind: BuiltInShapeKind,
  width: number,
  height: number,
  options: {
    strokeWidth?: number;
    cornerRadiusRatio?: number;
    arrowheadScale?: number;
    curveAmount?: number;
  } = {}
): ShapePathSpec {
  const w = Math.max(0.1, width);
  const h = Math.max(0.1, height);
  const hw = w / 2;
  const hh = h / 2;
  const cornerRatio = Math.max(0, Math.min(0.45, options.cornerRadiusRatio ?? 0.18));

  switch (kind) {
    case 'rectangle': {
      const pts = [
        new THREE.Vector2(-hw, hh),
        new THREE.Vector2(hw, hh),
        new THREE.Vector2(hw, -hh),
        new THREE.Vector2(-hw, -hh),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'rounded-rectangle': {
      const pts = buildRoundedRectPoints(hw, hh, Math.min(w, h) * cornerRatio);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'circle': {
      const r = Math.min(hw, hh);
      const pts = sampleCircleArc(0, 0, r, r, 0, Math.PI * 2, 48).slice(0, -1);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'ellipse': {
      const pts = sampleCircleArc(0, 0, hw, hh, 0, Math.PI * 2, 56).slice(0, -1);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'triangle': {
      const pts = [
        new THREE.Vector2(0, hh),
        new THREE.Vector2(hw, -hh),
        new THREE.Vector2(-hw, -hh),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'right-triangle': {
      const pts = [
        new THREE.Vector2(-hw, hh),
        new THREE.Vector2(hw, -hh),
        new THREE.Vector2(-hw, -hh),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'diamond': {
      const pts = [
        new THREE.Vector2(0, hh),
        new THREE.Vector2(hw, 0),
        new THREE.Vector2(0, -hh),
        new THREE.Vector2(-hw, 0),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'parallelogram': {
      const skew = Math.min(hw * 0.65, w * 0.22);
      const pts = [
        new THREE.Vector2(-hw + skew, hh),
        new THREE.Vector2(hw, hh),
        new THREE.Vector2(hw - skew, -hh),
        new THREE.Vector2(-hw, -hh),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'trapezoid': {
      const inset = Math.min(hw * 0.55, w * 0.18);
      const pts = [
        new THREE.Vector2(-hw + inset, hh),
        new THREE.Vector2(hw - inset, hh),
        new THREE.Vector2(hw, -hh),
        new THREE.Vector2(-hw, -hh),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'pentagon': {
      const pts = buildRegularPolygonPoints(hw, hh, 5);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'hexagon': {
      const pts = buildRegularPolygonPoints(hw, hh, 6, 0);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'octagon': {
      const pts = buildRegularPolygonPoints(hw, hh, 8, Math.PI / 8);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'star-5': {
      const pts = buildStarPoints(hw, hh, 5, 0.42);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'star-6': {
      const pts = buildStarPoints(hw, hh, 6, 0.5);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'pill': {
      const r = Math.min(hw, hh);
      const flat = Math.max(0, hw - r);
      const segs = 14;
      const pts = [
        ...sampleCircleArc(flat, 0, r, r, Math.PI / 2, -Math.PI / 2, segs),
        ...sampleCircleArc(-flat, 0, r, r, -Math.PI / 2, -Math.PI * 1.5, segs),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'cross': {
      const armW = hw * 0.36;
      const armH = hh * 0.36;
      const pts = [
        new THREE.Vector2(-armW, hh),
        new THREE.Vector2(armW, hh),
        new THREE.Vector2(armW, armH),
        new THREE.Vector2(hw, armH),
        new THREE.Vector2(hw, -armH),
        new THREE.Vector2(armW, -armH),
        new THREE.Vector2(armW, -hh),
        new THREE.Vector2(-armW, -hh),
        new THREE.Vector2(-armW, -armH),
        new THREE.Vector2(-hw, -armH),
        new THREE.Vector2(-hw, armH),
        new THREE.Vector2(-armW, armH),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'banner': {
      const notch = Math.min(hw * 0.45, w * 0.16);
      const pts = [
        new THREE.Vector2(-hw, hh),
        new THREE.Vector2(hw - notch, hh),
        new THREE.Vector2(hw, 0),
        new THREE.Vector2(hw - notch, -hh),
        new THREE.Vector2(-hw, -hh),
        new THREE.Vector2(-hw + notch * 0.72, 0),
      ];
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'cloud': {
      // Smooth closed scalloped cloud contour using harmonic lobe radii around ellipse base
      const pts: THREE.Vector2[] = [];
      const steps = 64;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const lobe = 1 + 0.13 * Math.cos(6 * a) + 0.06 * Math.sin(3 * a);
        pts.push(
          new THREE.Vector2(Math.cos(a) * hw * 0.88 * lobe, Math.sin(a) * hh * 0.84 * lobe)
        );
      }
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'speech-bubble': {
      const pts = buildSpeechBubblePoints(hw, hh, cornerRatio);
      return {
        fillLoop: pts,
        strokePolylines: [{ points: pts, closed: true }],
        arrowheadPolygons: [],
      };
    }

    case 'bracket': {
      // Crisp left editorial brace `{` spanning full bounding height
      const spineX = 0;
      const curvePts: THREE.Vector2[] = [];
      const topCurve = new THREE.CubicBezierCurve(
        new THREE.Vector2(hw, hh),
        new THREE.Vector2(spineX + hw * 0.12, hh),
        new THREE.Vector2(spineX, hh * 0.85),
        new THREE.Vector2(spineX, hh * 0.52)
      );
      const midTop = new THREE.CubicBezierCurve(
        new THREE.Vector2(spineX, hh * 0.52),
        new THREE.Vector2(spineX, hh * 0.18),
        new THREE.Vector2(-hw * 0.35, 0.06 * hh),
        new THREE.Vector2(-hw, 0)
      );
      const midBot = new THREE.CubicBezierCurve(
        new THREE.Vector2(-hw, 0),
        new THREE.Vector2(-hw * 0.35, -0.06 * hh),
        new THREE.Vector2(spineX, -hh * 0.18),
        new THREE.Vector2(spineX, -hh * 0.52)
      );
      const botCurve = new THREE.CubicBezierCurve(
        new THREE.Vector2(spineX, -hh * 0.52),
        new THREE.Vector2(spineX, -hh * 0.85),
        new THREE.Vector2(spineX + hw * 0.12, -hh),
        new THREE.Vector2(hw, -hh)
      );
      curvePts.push(
        ...topCurve.getPoints(10),
        ...midTop.getPoints(10).slice(1),
        ...midBot.getPoints(10).slice(1),
        ...botCurve.getPoints(10).slice(1)
      );
      return {
        fillLoop: null,
        strokePolylines: [{ points: curvePts, closed: false }],
        arrowheadPolygons: [],
      };
    }
  }
}

function createPolygonBufferGeometry(
  polygons: ReadonlyArray<ReadonlyArray<THREE.Vector2>>
): THREE.BufferGeometry | null {
  if (polygons.length === 0) return null;
  const shapes: THREE.Shape[] = [];
  for (const loop of polygons) {
    if (loop.length < 3) continue;
    const s = new THREE.Shape();
    s.moveTo(loop[0].x, loop[0].y);
    for (let i = 1; i < loop.length; i++) {
      s.lineTo(loop[i].x, loop[i].y);
    }
    s.closePath();
    shapes.push(s);
  }
  if (shapes.length === 0) return null;
  return new THREE.ShapeGeometry(shapes);
}

function extractShapePolygonTris(
  polygons: ReadonlyArray<ReadonlyArray<THREE.Vector2>>
): Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]> {
  const baseGeom = createPolygonBufferGeometry(polygons);
  if (!baseGeom) return [];
  const pos = baseGeom.getAttribute('position');
  const idx = baseGeom.getIndex();
  const count = idx ? idx.count : pos.count;
  const tris: Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]> = [];
  const make = (vi: number): RawTriangleInput => {
    const x = pos.getX(vi);
    const y = pos.getY(vi);
    return { x, y, u: x, v: y, arc: x, across: y };
  };
  for (let i = 0; i < count; i += 3) {
    const i0 = idx ? idx.getX(i) : i;
    const i1 = idx ? idx.getX(i + 1) : i + 1;
    const i2 = idx ? idx.getX(i + 2) : i + 2;
    tris.push([make(i0), make(i1), make(i2)]);
  }
  baseGeom.dispose();
  return tris;
}

/**
 * Splits a contour into dashes while returning each run's continuous cumulative
 * `startArcOffset` (gaps advance arc length so procedural grain NEVER resets!).
 */
function sampleDashedRuns(
  points: ReadonlyArray<THREE.Vector2>,
  closed: boolean,
  dashLen: number,
  gapLen: number
): Array<{ points: THREE.Vector2[]; startArcOffset: number }> {
  if (points.length < 2) return [];
  const segCount = closed ? points.length : points.length - 1;
  const runs: Array<{ points: THREE.Vector2[]; startArcOffset: number }> = [];
  let inDash = true;
  let remaining = dashLen;
  let totalArc = 0;
  let currentRun: THREE.Vector2[] = [];
  let currentStartArc = 0;

  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const segVec = b.clone().sub(a);
    const segLen = segVec.length();
    if (segLen < 1e-6) continue;
    const dir = segVec.divideScalar(segLen);
    let cursor = 0;

    if (inDash && currentRun.length === 0) {
      currentRun.push(a.clone());
      currentStartArc = totalArc;
    }

    while (cursor < segLen - 1e-6) {
      const step = Math.min(remaining, segLen - cursor);
      cursor += step;
      remaining -= step;
      const worldArcNow = totalArc + cursor;
      const pt = a.clone().addScaledVector(dir, cursor);

      if (inDash) {
        currentRun.push(pt);
      }

      if (remaining <= 1e-6) {
        if (inDash) {
          if (currentRun.length >= 2) {
            runs.push({ points: currentRun, startArcOffset: currentStartArc });
          }
          currentRun = [];
          inDash = false;
          remaining = gapLen;
        } else {
          inDash = true;
          remaining = dashLen;
          currentRun = [pt];
          currentStartArc = worldArcNow;
        }
      }
    }
    totalArc += segLen;
  }
  if (inDash && currentRun.length >= 2) {
    runs.push({ points: currentRun, startArcOffset: currentStartArc });
  }
  return runs;
}

function appendRibbonTrianglesWithCoords(
  points: ReadonlyArray<THREE.Vector2>,
  closed: boolean,
  halfWidth: number,
  outTris: Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]>,
  startArcOffset = 0,
  outerScale = 1
): void {
  const n = points.length;
  if (n < 2) return;

  const inner: THREE.Vector2[] = new Array(n);
  const outer: THREE.Vector2[] = new Array(n);
  const cumArc: number[] = new Array(n + 1);
  cumArc[0] = startArcOffset;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    cumArc[i + 1] = cumArc[i] + a.distanceTo(b);
  }

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];

    let dirPrev = new THREE.Vector2(0, 0);
    let dirNext = new THREE.Vector2(0, 0);

    if (i > 0 || closed) {
      dirPrev = cur.clone().sub(prev);
      if (dirPrev.lengthSq() > 1e-10) dirPrev.normalize();
    }
    if (i < n - 1 || closed) {
      dirNext = next.clone().sub(cur);
      if (dirNext.lengthSq() > 1e-10) dirNext.normalize();
    }

    let n1 = new THREE.Vector2(-dirPrev.y, dirPrev.x);
    let n2 = new THREE.Vector2(-dirNext.y, dirNext.x);

    if (!closed && i === 0) n1 = n2.clone();
    if (!closed && i === n - 1) n2 = n1.clone();

    const avg = n1.clone().add(n2);
    let miterDir: THREE.Vector2;
    let miterScale = 1;
    if (avg.lengthSq() < 1e-6) {
      miterDir = n2.clone();
    } else {
      miterDir = avg.normalize();
      const dot = miterDir.dot(n2);
      miterScale = Math.abs(dot) > 0.28 ? Math.min(2.2, 1 / dot) : 2.2;
    }

    const offset = halfWidth * miterScale;
    outer[i] = cur.clone().addScaledVector(miterDir, offset);
    inner[i] = cur.clone().addScaledVector(miterDir, -offset);
  }

  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const arcA = cumArc[i];
    const arcB = cumArc[i + 1];
    const oA: RawTriangleInput = { x: outer[i].x, y: outer[i].y, u: arcA, v: 1, arc: arcA, across: outerScale };
    const iA: RawTriangleInput = { x: inner[i].x, y: inner[i].y, u: arcA, v: 0, arc: arcA, across: -outerScale };
    const oB: RawTriangleInput = { x: outer[j].x, y: outer[j].y, u: arcB, v: 1, arc: arcB, across: outerScale };
    const iB: RawTriangleInput = { x: inner[j].x, y: inner[j].y, u: arcB, v: 0, arc: arcB, across: -outerScale };
    outTris.push([oA, iA, oB]);
    outTris.push([iA, iB, oB]);
  }
}

function createRibbonStrokeRawTris(
  polylines: ReadonlyArray<{ points: THREE.Vector2[]; closed: boolean }>,
  strokeWidth: number,
  dash: ShapeStrokeDash,
  outerScale = 1
): Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]> {
  const hw = Math.max(0.008, strokeWidth * 0.5) * outerScale;
  const tris: Array<[RawTriangleInput, RawTriangleInput, RawTriangleInput]> = [];

  for (const poly of polylines) {
    if (dash === 'solid') {
      appendRibbonTrianglesWithCoords(poly.points, poly.closed, hw, tris, 0, outerScale);
    } else {
      const dashLen = dash === 'dotted' ? strokeWidth * 1.15 : strokeWidth * 2.8;
      const gapLen = dash === 'dotted' ? strokeWidth * 1.55 : strokeWidth * 1.75;
      const runs = sampleDashedRuns(poly.points, poly.closed, dashLen, gapLen);
      for (const run of runs) {
        appendRibbonTrianglesWithCoords(run.points, false, hw, tris, run.startArcOffset, outerScale);
      }
    }
  }
  return tris;
}

/**
 * Builds complete single-coverage crisp vector 3D geometries for any of the 20 built-in shapes.
 * Subtracts outline triangles from fill triangles so opacity < 1 NEVER double-blends along borders.
 */
export function buildBuiltInShapeGeometries(
  kind: BuiltInShapeKind,
  width: number,
  height: number,
  options: {
    strokeWidth: number;
    strokeDash: ShapeStrokeDash;
    cornerRadiusRatio: number;
    arrowheadScale: number;
    curveAmount: number;
    opacity?: number;
    seed?: number;
    hasOutline?: boolean;
    hazePadRatio?: number;
  }
): BuiltShapeGeometries {
  const opacity = Number.isFinite(options.opacity) ? options.opacity! : 1;
  const seed = Number.isFinite(options.seed) ? options.seed! : 0;
  const hasOutline = options.hasOutline ?? true;
  const hazePadRatio = Math.max(0, Number.isFinite(options.hazePadRatio) ? options.hazePadRatio! : 0);
  const outerScale = 1 + hazePadRatio;

  const spec = computeBuiltInShapePaths(kind, width, height, options);
  const strokeRawTris = createRibbonStrokeRawTris(
    spec.strokePolylines,
    options.strokeWidth,
    options.strokeDash,
    outerScale
  );
  // Mask fill strictly against the full 1.0x core unpadded outline on BOTH boards
  // so fills never double-blend underneath the outline (zero dark seam, strict 0 overlap).
  const maskStrokeTris = hasOutline
    ? hazePadRatio > 0.001
      ? createRibbonStrokeRawTris(spec.strokePolylines, options.strokeWidth, options.strokeDash, 1.0)
      : strokeRawTris
    : [];

  const strokeGeom = buildSingleCoverageGeometryFromTriangles(
    strokeRawTris,
    opacity,
    seed,
    options.strokeWidth
  ).geometry;

  const fillRawTris = spec.fillLoop ? extractShapePolygonTris([spec.fillLoop]) : [];
  const fillGeom =
    fillRawTris.length > 0
      ? buildMaskedPolygonGeometry(fillRawTris, maskStrokeTris, opacity, seed, options.strokeWidth)
      : null;

  const headRawTris =
    spec.arrowheadPolygons.length > 0 ? extractShapePolygonTris(spec.arrowheadPolygons) : [];
  const arrowheadGeom =
    headRawTris.length > 0
      ? buildSingleCoverageGeometryFromTriangles(headRawTris, opacity, seed, options.strokeWidth).geometry
      : null;

  const hw = Math.max(0.05, width / 2);
  const hh = Math.max(0.05, height / 2);
  const outlinePts = [
    new THREE.Vector3(-hw, hh, 0),
    new THREE.Vector3(hw, hh, 0),
    new THREE.Vector3(hw, hh, 0),
    new THREE.Vector3(hw, -hh, 0),
    new THREE.Vector3(hw, -hh, 0),
    new THREE.Vector3(-hw, -hh, 0),
    new THREE.Vector3(-hw, -hh, 0),
    new THREE.Vector3(-hw, hh, 0),
  ];
  const outlineLoopGeom = new THREE.BufferGeometry().setFromPoints(outlinePts);

  return {
    fillGeom,
    strokeGeom,
    arrowheadGeom,
    outlineLoopGeom,
  };
}

/**
 * Produces normalized 24x24 SVG path data for rendering accurate vector icons in the selector grid.
 */
export function getBuiltInShapeIconPaths(kind: BuiltInShapeKind): {
  strokePaths: string[];
  fillPaths: string[];
} {
  const def = getShapeDefinition(kind);
  const spec = computeBuiltInShapePaths(kind, 18, def.isLineLike ? 9 : 16, {
    strokeWidth: 1.5,
    arrowheadScale: 0.9,
    cornerRadiusRatio: 0.2,
    curveAmount: 0.4,
  });

  const toSvgPt = (p: THREE.Vector2) =>
    `${(p.x + 12).toFixed(1)} ${(12 - p.y).toFixed(1)}`;

  const strokePaths = spec.strokePolylines.map((poly) => {
    const cmds = poly.points.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${toSvgPt(pt)}`);
    if (poly.closed) cmds.push('Z');
    return cmds.join(' ');
  });

  const fillPaths = spec.arrowheadPolygons.map((poly) => {
    const cmds = poly.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${toSvgPt(pt)}`);
    cmds.push('Z');
    return cmds.join(' ');
  });

  return { strokePaths, fillPaths };
}

export function getAllBuiltInShapeIconSpecs() {
  return BUILT_IN_SHAPES.map((def) => ({
    ...def,
    icon: getBuiltInShapeIconPaths(def.kind),
  }));
}
