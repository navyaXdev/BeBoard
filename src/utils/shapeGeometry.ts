import * as THREE from 'three';
import {
  BUILT_IN_SHAPES,
  type BuiltInShapeKind,
  type ShapeStrokeDash,
  getShapeDefinition,
} from '../types/shape';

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

function buildArrowheadTriangle(
  tip: THREE.Vector2,
  dir: THREE.Vector2,
  headLen: number,
  headHalfW: number
): THREE.Vector2[] {
  const norm = dir.clone().normalize();
  const perp = new THREE.Vector2(-norm.y, norm.x);
  const baseCenter = tip.clone().addScaledVector(norm, -headLen);
  return [
    tip.clone(),
    baseCenter.clone().addScaledVector(perp, headHalfW),
    baseCenter.clone().addScaledVector(perp, -headHalfW),
  ];
}

/**
 * Computes exact 2D local geometry contours for all 20 built-in shapes.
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
  const strokeW = Math.max(0.02, options.strokeWidth ?? 0.06);
  const cornerRatio = Math.max(0, Math.min(0.45, options.cornerRadiusRatio ?? 0.18));
  const arrowScale = Math.max(0.6, Math.min(2.0, options.arrowheadScale ?? 1.0));
  const curveAmt = Math.max(-0.6, Math.min(0.6, options.curveAmount ?? 0.35));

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

    case 'line': {
      return {
        fillLoop: null,
        strokePolylines: [
          {
            points: [new THREE.Vector2(-hw, 0), new THREE.Vector2(hw, 0)],
            closed: false,
          },
        ],
        arrowheadPolygons: [],
      };
    }

    case 'single-arrow': {
      const headLen = Math.max(0.14, Math.min(w * 0.42, strokeW * 4.2 * arrowScale));
      const headHalfW = headLen * 0.62;
      const shaftEnd = Math.max(-hw + 0.04, hw - headLen * 0.85);
      const tip = new THREE.Vector2(hw, 0);
      return {
        fillLoop: null,
        strokePolylines: [
          {
            points: [new THREE.Vector2(-hw, 0), new THREE.Vector2(shaftEnd, 0)],
            closed: false,
          },
        ],
        arrowheadPolygons: [
          buildArrowheadTriangle(tip, new THREE.Vector2(1, 0), headLen, headHalfW),
        ],
      };
    }

    case 'double-arrow': {
      const headLen = Math.max(0.14, Math.min(w * 0.34, strokeW * 4.0 * arrowScale));
      const headHalfW = headLen * 0.62;
      const leftShaft = Math.min(0, -hw + headLen * 0.85);
      const rightShaft = Math.max(0, hw - headLen * 0.85);
      return {
        fillLoop: null,
        strokePolylines: [
          {
            points: [new THREE.Vector2(leftShaft, 0), new THREE.Vector2(rightShaft, 0)],
            closed: false,
          },
        ],
        arrowheadPolygons: [
          buildArrowheadTriangle(
            new THREE.Vector2(-hw, 0),
            new THREE.Vector2(-1, 0),
            headLen,
            headHalfW
          ),
          buildArrowheadTriangle(
            new THREE.Vector2(hw, 0),
            new THREE.Vector2(1, 0),
            headLen,
            headHalfW
          ),
        ],
      };
    }

    case 'curved-arrow': {
      const headLen = Math.max(0.15, Math.min(w * 0.38, strokeW * 4.2 * arrowScale));
      const headHalfW = headLen * 0.62;
      const bendY = curveAmt * h * 1.4;
      const endY = -bendY * 0.35;
      const p0 = new THREE.Vector2(-hw, endY);
      const p1 = new THREE.Vector2(0, endY + bendY);
      const p2 = new THREE.Vector2(hw, endY);
      const curve = new THREE.QuadraticBezierCurve(p0, p1, p2);
      const fullPts = curve.getPoints(32);
      const endDir = p2.clone().sub(p1).normalize();
      if (endDir.lengthSq() < 1e-6) endDir.set(1, 0);

      // Trim shaft end slightly so it meets arrowhead cleanly without poking through the tip
      const shaftPts = fullPts.slice(0, -2);
      shaftPts.push(p2.clone().addScaledVector(endDir, -headLen * 0.78));

      return {
        fillLoop: null,
        strokePolylines: [{ points: shaftPts, closed: false }],
        arrowheadPolygons: [buildArrowheadTriangle(p2, endDir, headLen, headHalfW)],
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

function sampleDashedRuns(
  points: ReadonlyArray<THREE.Vector2>,
  closed: boolean,
  dashLen: number,
  gapLen: number
): THREE.Vector2[][] {
  if (points.length < 2) return [];
  const segCount = closed ? points.length : points.length - 1;
  const runs: THREE.Vector2[][] = [];
  let inDash = true;
  let remaining = dashLen;
  let currentRun: THREE.Vector2[] = [];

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
    }

    while (cursor < segLen - 1e-6) {
      const step = Math.min(remaining, segLen - cursor);
      cursor += step;
      remaining -= step;
      const pt = a.clone().addScaledVector(dir, cursor);

      if (inDash) {
        currentRun.push(pt);
      }

      if (remaining <= 1e-6) {
        if (inDash) {
          if (currentRun.length >= 2) runs.push(currentRun);
          currentRun = [];
          inDash = false;
          remaining = gapLen;
        } else {
          inDash = true;
          remaining = dashLen;
          currentRun = [pt];
        }
      }
    }
  }
  if (inDash && currentRun.length >= 2) {
    runs.push(currentRun);
  }
  return runs;
}

function appendRibbonTriangles(
  points: ReadonlyArray<THREE.Vector2>,
  closed: boolean,
  halfWidth: number,
  positions: number[]
): void {
  const n = points.length;
  if (n < 2) return;

  const inner: THREE.Vector2[] = new Array(n);
  const outer: THREE.Vector2[] = new Array(n);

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
    const oA = outer[i];
    const iA = inner[i];
    const oB = outer[j];
    const iB = inner[j];

    positions.push(
      oA.x, oA.y, 0,
      iA.x, iA.y, 0,
      oB.x, oB.y, 0,
      iA.x, iA.y, 0,
      iB.x, iB.y, 0,
      oB.x, oB.y, 0
    );
  }
}

function createRibbonStrokeGeometry(
  polylines: ReadonlyArray<{ points: THREE.Vector2[]; closed: boolean }>,
  strokeWidth: number,
  dash: ShapeStrokeDash
): THREE.BufferGeometry | null {
  const hw = Math.max(0.008, strokeWidth * 0.5);
  const positions: number[] = [];

  for (const poly of polylines) {
    if (dash === 'solid') {
      appendRibbonTriangles(poly.points, poly.closed, hw, positions);
    } else {
      const dashLen = dash === 'dotted' ? strokeWidth * 1.15 : strokeWidth * 2.8;
      const gapLen = dash === 'dotted' ? strokeWidth * 1.55 : strokeWidth * 1.75;
      const runs = sampleDashedRuns(poly.points, poly.closed, dashLen, gapLen);
      for (const run of runs) {
        appendRibbonTriangles(run, false, hw, positions);
      }
    }
  }

  if (positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds complete crisp vector 3D geometries for any of the 20 built-in shapes.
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
  }
): BuiltShapeGeometries {
  const spec = computeBuiltInShapePaths(kind, width, height, options);
  const fillGeom = spec.fillLoop ? createPolygonBufferGeometry([spec.fillLoop]) : null;
  const strokeGeom = createRibbonStrokeGeometry(
    spec.strokePolylines,
    options.strokeWidth,
    options.strokeDash
  );
  const arrowheadGeom = createPolygonBufferGeometry(spec.arrowheadPolygons);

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
