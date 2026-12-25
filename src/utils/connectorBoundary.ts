import type {
  ConnectorBoundaryPolyline,
  ConnectorTargetBounds,
} from '../types/connector';
import { computeBuiltInShapePaths } from './shapeGeometry';
import { extractNormalizedSvgBoundaryPolylines } from './svgBoundaryParser';

export interface LocalBoundaryProjection {
  /** Closest boundary point in unrotated object-local coordinates */
  x: number;
  y: number;
  /** Unit outward boundary normal in object-local coordinates */
  normalX: number;
  normalY: number;
  /** Distance from query point `(lx, ly)` to the closest boundary point (>= 0) */
  boundaryDistance: number;
  /** Shortest distance to the filled object surface (0 if inside a closed shape) */
  surfaceDistance: number;
  /** True when `(lx, ly)` lies inside a closed shape */
  isInside: boolean;
  /** Normalized perimeter parameter [0, 1) along the contour */
  perimeterT: number;
}

const builtInOutlineCache = new Map<string, ConnectorBoundaryPolyline[]>();

function normalizeVec2(nx: number, ny: number, fallbackX = 0, fallbackY = 1): { x: number; y: number } {
  const len = Math.hypot(nx, ny);
  if (len < 1e-7) return { x: fallbackX, y: fallbackY };
  return { x: nx / len, y: ny / len };
}

function signedArea(pts: ReadonlyArray<{ x: number; y: number }>): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function isPointInsidePolygon(
  lx: number,
  ly: number,
  pts: ReadonlyArray<{ x: number; y: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersects =
      yi > ly !== yj > ly &&
      lx < ((xj - xi) * (ly - yi)) / (yj - yi + (yj === yi ? 1e-12 : 0)) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function projectOntoRoundedBox(
  lx: number,
  ly: number,
  hw: number,
  hh: number,
  radius: number
): LocalBoundaryProjection {
  const r = Math.max(0, Math.min(hw * 0.92, hh * 0.92, radius));
  const ihw = Math.max(0, hw - r);
  const ihh = Math.max(0, hh - r);

  const ax = Math.abs(lx);
  const ay = Math.abs(ly);
  const sx = lx >= 0 ? 1 : -1;
  const sy = ly >= 0 ? 1 : -1;
  const dx = ax - ihw;
  const dy = ay - ihh;

  // Approximate total perimeter for stable perimeterT
  const flatTop = Math.max(0, ihw * 2);
  const flatSide = Math.max(0, ihh * 2);
  const arcQuarter = Math.PI * 0.5 * r;
  const perimeter = Math.max(1e-5, 2 * flatTop + 2 * flatSide + 4 * arcQuarter);

  const computeRoundedPerimeterT = (bx: number, by: number): number => {
    // Walk CCW starting at top-center (0, +hh) -> left -> bottom -> right -> top
    const angle = Math.atan2(by, bx);
    // Monotonic normalized angle mapped to [0, 1) starting at +Y axis
    const raw = (Math.PI / 2 - angle) / (Math.PI * 2);
    return ((raw % 1) + 1) % 1;
  };

  // Corner region (both axes extend past flat inner box)
  if (r > 1e-5 && dx > 0 && dy > 0) {
    const cornerDist = Math.hypot(dx, dy);
    const ux = cornerDist > 1e-7 ? dx / cornerDist : 0.70710678;
    const uy = cornerDist > 1e-7 ? dy / cornerDist : 0.70710678;
    const px = sx * (ihw + ux * r);
    const py = sy * (ihh + uy * r);
    const isInside = cornerDist <= r;
    const boundaryDist = Math.abs(cornerDist - r);
    return {
      x: px,
      y: py,
      normalX: sx * ux,
      normalY: sy * uy,
      boundaryDistance: boundaryDist,
      surfaceDistance: isInside ? 0 : boundaryDist,
      isInside,
      perimeterT: computeRoundedPerimeterT(px, py),
    };
  }

  // Sharp rectangle or flat edge band
  if (ax <= hw && ay <= hh) {
    // Inside or on rectangular edge: project onto closest straight side
    const distX = hw - ax;
    const distY = hh - ay;
    let px = lx;
    let py = ly;
    let nx = 0;
    let ny = 0;
    let bDist = 0;

    if (distX < distY) {
      px = sx * hw;
      py = Math.max(-ihh, Math.min(ihh, ly));
      nx = sx;
      ny = 0;
      bDist = distX;
    } else {
      px = Math.max(-ihw, Math.min(ihw, lx));
      py = sy * hh;
      nx = 0;
      ny = sy;
      bDist = distY;
    }

    return {
      x: px,
      y: py,
      normalX: nx,
      normalY: ny,
      boundaryDistance: bDist,
      surfaceDistance: 0,
      isInside: true,
      perimeterT: computeRoundedPerimeterT(px, py),
    };
  }

  // Outside along straight edges or sharp corner (when r == 0)
  const clampedX = Math.max(-hw, Math.min(hw, lx));
  const clampedY = Math.max(-hh, Math.min(hh, ly));
  const ox = lx - clampedX;
  const oy = ly - clampedY;
  const dist = Math.hypot(ox, oy);
  const norm = normalizeVec2(
    ox,
    oy,
    Math.abs(lx / Math.max(hw, 1e-4)) >= Math.abs(ly / Math.max(hh, 1e-4)) ? sx : 0,
    Math.abs(ly / Math.max(hh, 1e-4)) > Math.abs(lx / Math.max(hw, 1e-4)) ? sy : 0
  );
  void perimeter;
  return {
    x: clampedX,
    y: clampedY,
    normalX: norm.x,
    normalY: norm.y,
    boundaryDistance: dist,
    surfaceDistance: dist,
    isInside: false,
    perimeterT: computeRoundedPerimeterT(clampedX, clampedY),
  };
}

function projectOntoCircle(
  lx: number,
  ly: number,
  radius: number
): LocalBoundaryProjection {
  const r = Math.max(0.05, radius);
  const len = Math.hypot(lx, ly);
  const angle = len > 1e-7 ? Math.atan2(ly, lx) : Math.PI / 2;
  const nx = Math.cos(angle);
  const ny = Math.sin(angle);
  const px = nx * r;
  const py = ny * r;
  const isInside = len <= r;
  const bDist = Math.abs(len - r);
  const perimeterT = (((Math.PI / 2 - angle) / (Math.PI * 2)) % 1 + 1) % 1;
  return {
    x: px,
    y: py,
    normalX: nx,
    normalY: ny,
    boundaryDistance: bDist,
    surfaceDistance: isInside ? 0 : bDist,
    isInside,
    perimeterT,
  };
}

function projectOntoEllipse(
  lx: number,
  ly: number,
  rxRaw: number,
  ryRaw: number
): LocalBoundaryProjection {
  const rx = Math.max(0.05, rxRaw);
  const ry = Math.max(0.05, ryRaw);
  if (Math.abs(rx - ry) < 1e-5) {
    return projectOntoCircle(lx, ly, rx);
  }

  const ax = Math.abs(lx);
  const ay = Math.abs(ly);
  const insideMetric = (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry);
  const isInside = insideMetric <= 1;

  // First-quadrant Newton projection onto (rx cos t, ry sin t)
  let t = Math.atan2(ay * rx, ax * ry);
  if (!Number.isFinite(t)) t = Math.PI / 4;

  const cDiff = rx * rx - ry * ry;
  for (let i = 0; i < 6; i++) {
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);
    const f = cDiff * cosT * sinT - ax * rx * sinT + ay * ry * cosT;
    const fp = cDiff * (cosT * cosT - sinT * sinT) - ax * rx * cosT - ay * ry * sinT;
    if (Math.abs(fp) < 1e-9) break;
    t = Math.max(0, Math.min(Math.PI / 2, t - f / fp));
  }

  const px = (lx >= 0 ? 1 : -1) * rx * Math.cos(t);
  const py = (ly >= 0 ? 1 : -1) * ry * Math.sin(t);
  const bDist = Math.hypot(lx - px, ly - py);
  const gradX = px / (rx * rx);
  const gradY = py / (ry * ry);
  const norm = normalizeVec2(gradX, gradY);
  const angle = Math.atan2(py, px);
  const perimeterT = (((Math.PI / 2 - angle) / (Math.PI * 2)) % 1 + 1) % 1;

  return {
    x: px,
    y: py,
    normalX: norm.x,
    normalY: norm.y,
    boundaryDistance: bDist,
    surfaceDistance: isInside ? 0 : bDist,
    isInside,
    perimeterT,
  };
}

function projectOntoPolylines(
  lx: number,
  ly: number,
  polylines: ReadonlyArray<ConnectorBoundaryPolyline>
): LocalBoundaryProjection {
  let totalPerimeter = 0;
  const polyMeta = polylines.map((pl) => {
    const segLengths: number[] = [];
    let lenSum = 0;
    const n = pl.points.length;
    const segCount = pl.closed ? n : Math.max(0, n - 1);
    for (let i = 0; i < segCount; i++) {
      const a = pl.points[i];
      const b = pl.points[(i + 1) % n];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      segLengths.push(len);
      lenSum += len;
    }
    const startOffset = totalPerimeter;
    totalPerimeter += lenSum;
    const ccw = pl.closed ? signedArea(pl.points) >= 0 : true;
    return { pl, segLengths, startOffset, ccw };
  });

  let bestDistSq = Infinity;
  let bestX = lx;
  let bestY = ly;
  let bestNx = 0;
  let bestNy = 1;
  let bestLenPos = 0;
  let anyInside = false;

  for (const meta of polyMeta) {
    const { pl, segLengths, startOffset, ccw } = meta;
    const pts = pl.points;
    const n = pts.length;
    if (n < 2) continue;

    if (pl.closed && isPointInsidePolygon(lx, ly, pts)) {
      anyInside = !anyInside;
    }

    let accumLen = startOffset;
    for (let i = 0; i < segLengths.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const segLen = segLengths[i];
      if (segLen < 1e-7) {
        accumLen += segLen;
        continue;
      }

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const u = Math.max(0, Math.min(1, ((lx - a.x) * dx + (ly - a.y) * dy) / (segLen * segLen)));
      const px = a.x + u * dx;
      const py = a.y + u * dy;
      const distSq = (lx - px) * (lx - px) + (ly - py) * (ly - py);

      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestX = px;
        bestY = py;
        bestLenPos = accumLen + u * segLen;

        if (pl.closed) {
          // Outward perpendicular normal respecting polygon winding (CCW -> right-hand normal)
          const invLen = 1 / segLen;
          const nx = ccw ? dy * invLen : -dy * invLen;
          const ny = ccw ? -dx * invLen : dx * invLen;
          bestNx = nx;
          bestNy = ny;
        } else {
          const away = normalizeVec2(lx - px, ly - py, dy, -dx);
          bestNx = away.x;
          bestNy = away.y;
        }
      }

      accumLen += segLen;
    }
  }

  const bDist = Number.isFinite(bestDistSq) ? Math.sqrt(bestDistSq) : 0;
  const perimeterT = totalPerimeter > 1e-6 ? (bestLenPos / totalPerimeter) % 1 : 0;

  return {
    x: bestX,
    y: bestY,
    normalX: bestNx,
    normalY: bestNy,
    boundaryDistance: bDist,
    surfaceDistance: anyInside ? 0 : bDist,
    isInside: anyInside,
    perimeterT,
  };
}

/**
 * Returns normalized `[-0.5..+0.5]` boundary polylines in unrotated object-local coordinates.
 */
export function getNormalizedTargetBoundaryOutline(
  target: ConnectorTargetBounds
): ConnectorBoundaryPolyline[] {
  const b = target.boundary ?? { kind: 'rect' };

  if (b.kind === 'rect') {
    return [
      {
        points: [
          { x: -0.5, y: 0.5 },
          { x: 0.5, y: 0.5 },
          { x: 0.5, y: -0.5 },
          { x: -0.5, y: -0.5 },
        ],
        closed: true,
      },
    ];
  }

  if (b.kind === 'rounded-rect') {
    const cacheKey = `rr:${target.width.toFixed(3)}:${target.height.toFixed(3)}:${b.cornerRadiusRatio.toFixed(3)}`;
    const hit = builtInOutlineCache.get(cacheKey);
    if (hit) return hit;
    const pathSpec = computeBuiltInShapePaths('rounded-rectangle', target.width, target.height, {
      cornerRadiusRatio: b.cornerRadiusRatio,
    });
    const out: ConnectorBoundaryPolyline[] = pathSpec.strokePolylines.map((pl) => ({
      closed: pl.closed,
      points: pl.points.map((p) => ({
        x: p.x / Math.max(0.05, target.width),
        y: p.y / Math.max(0.05, target.height),
      })),
    }));
    if (builtInOutlineCache.size > 200) builtInOutlineCache.clear();
    builtInOutlineCache.set(cacheKey, out);
    return out;
  }

  if (b.kind === 'circle') {
    const rNormX = Math.min(target.width, target.height) / (2 * Math.max(0.05, target.width));
    const rNormY = Math.min(target.width, target.height) / (2 * Math.max(0.05, target.height));
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      pts.push({ x: Math.cos(a) * rNormX, y: Math.sin(a) * rNormY });
    }
    return [{ points: pts, closed: true }];
  }

  if (b.kind === 'ellipse') {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      pts.push({ x: Math.cos(a) * 0.5, y: Math.sin(a) * 0.5 });
    }
    return [{ points: pts, closed: true }];
  }

  if (b.kind === 'pill') {
    const pathSpec = computeBuiltInShapePaths('pill', target.width, target.height);
    return pathSpec.strokePolylines.map((pl) => ({
      closed: pl.closed,
      points: pl.points.map((p) => ({
        x: p.x / Math.max(0.05, target.width),
        y: p.y / Math.max(0.05, target.height),
      })),
    }));
  }

  if (b.kind === 'builtin') {
    const ratio = b.cornerRadiusRatio ?? 0.18;
    const cacheKey = `${b.shapeKind}:${target.width.toFixed(3)}:${target.height.toFixed(3)}:${ratio.toFixed(3)}`;
    const hit = builtInOutlineCache.get(cacheKey);
    if (hit) return hit;

    const pathSpec = computeBuiltInShapePaths(b.shapeKind, target.width, target.height, {
      cornerRadiusRatio: ratio,
    });
    const out: ConnectorBoundaryPolyline[] = pathSpec.strokePolylines.map((pl) => ({
      closed: pl.closed,
      points: pl.points.map((p) => ({
        x: p.x / Math.max(0.05, target.width),
        y: p.y / Math.max(0.05, target.height),
      })),
    }));
    if (builtInOutlineCache.size > 200) builtInOutlineCache.clear();
    builtInOutlineCache.set(cacheKey, out);
    return out;
  }

  if (b.kind === 'custom-svg') {
    return extractNormalizedSvgBoundaryPolylines({
      cacheKey: b.cacheKey,
      svgMarkup: b.svgMarkup,
      viewBoxMinX: b.viewBoxMinX,
      viewBoxMinY: b.viewBoxMinY,
      viewBoxWidth: b.viewBoxWidth,
      viewBoxHeight: b.viewBoxHeight,
    });
  }

  return b.polylines.map((pl) => ({ ...pl }));
}

/**
 * Computes the exact closest point on the target object's actual boundary
 * from unrotated object-local coordinates `(localX, localY)`.
 */
export function projectLocalPointToTargetBoundary(
  target: ConnectorTargetBounds,
  localX: number,
  localY: number
): LocalBoundaryProjection {
  const w = Math.max(0.05, target.width);
  const h = Math.max(0.05, target.height);
  const hw = w / 2;
  const hh = h / 2;
  const spec = target.boundary ?? { kind: 'rect' };

  if (spec.kind === 'rect') {
    return projectOntoRoundedBox(localX, localY, hw, hh, 0);
  }
  if (spec.kind === 'rounded-rect') {
    const r = Math.min(w, h) * Math.max(0, Math.min(0.45, spec.cornerRadiusRatio));
    return projectOntoRoundedBox(localX, localY, hw, hh, r);
  }
  if (spec.kind === 'circle') {
    return projectOntoCircle(localX, localY, Math.min(hw, hh));
  }
  if (spec.kind === 'ellipse') {
    return projectOntoEllipse(localX, localY, hw, hh);
  }
  if (spec.kind === 'pill') {
    const r = Math.min(hw, hh);
    return projectOntoRoundedBox(localX, localY, hw, hh, r);
  }

  const normalizedPolys = getNormalizedTargetBoundaryOutline(target);
  const scaledPolys: ConnectorBoundaryPolyline[] = normalizedPolys.map((pl) => ({
    closed: pl.closed,
    points: pl.points.map((p) => ({ x: p.x * w, y: p.y * h })),
  }));
  return projectOntoPolylines(localX, localY, scaledPolys);
}

/**
 * Evaluates a point continuously along the target object's boundary perimeter at `t ∈ [0, 1)`.
 */
export function sampleTargetBoundaryAtT(
  target: ConnectorTargetBounds,
  perimeterT: number
): { x: number; y: number; normalX: number; normalY: number; boundaryT: number } {
  const tNorm = ((perimeterT % 1) + 1) % 1;
  const w = Math.max(0.05, target.width);
  const h = Math.max(0.05, target.height);
  const spec = target.boundary ?? { kind: 'rect' };

  if (spec.kind === 'circle' || spec.kind === 'ellipse') {
    const angle = Math.PI / 2 - tNorm * Math.PI * 2;
    const rx = spec.kind === 'circle' ? Math.min(w, h) / 2 : w / 2;
    const ry = spec.kind === 'circle' ? Math.min(w, h) / 2 : h / 2;
    const px = Math.cos(angle) * rx;
    const py = Math.sin(angle) * ry;
    const n = normalizeVec2(px / (rx * rx), py / (ry * ry));
    return { x: px, y: py, normalX: n.x, normalY: n.y, boundaryT: tNorm };
  }

  const normalizedPolys = getNormalizedTargetBoundaryOutline(target);
  const scaledPolys = normalizedPolys.map((pl) => ({
    closed: pl.closed,
    points: pl.points.map((p) => ({ x: p.x * w, y: p.y * h })),
  }));

  let totalLen = 0;
  for (const pl of scaledPolys) {
    const segCount = pl.closed ? pl.points.length : Math.max(0, pl.points.length - 1);
    for (let i = 0; i < segCount; i++) {
      const a = pl.points[i];
      const b = pl.points[(i + 1) % pl.points.length];
      totalLen += Math.hypot(b.x - a.x, b.y - a.y);
    }
  }

  if (totalLen < 1e-6) {
    return { x: 0, y: h / 2, normalX: 0, normalY: 1, boundaryT: 0 };
  }

  let targetDist = tNorm * totalLen;
  for (const pl of scaledPolys) {
    const n = pl.points.length;
    if (n < 2) continue;
    const ccw = pl.closed ? signedArea(pl.points) >= 0 : true;
    const segCount = pl.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pl.points[i];
      const b = pl.points[(i + 1) % n];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (targetDist <= len || i === segCount - 1) {
        const u = len > 1e-7 ? Math.max(0, Math.min(1, targetDist / len)) : 0;
        const px = a.x + u * dx;
        const py = a.y + u * dy;
        const inv = len > 1e-7 ? 1 / len : 1;
        const norm = pl.closed
          ? { x: ccw ? dy * inv : -dy * inv, y: ccw ? -dx * inv : dx * inv }
          : normalizeVec2(dy, -dx);
        return { x: px, y: py, normalX: norm.x, normalY: norm.y, boundaryT: tNorm };
      }
      targetDist -= len;
    }
  }

  return { x: 0, y: h / 2, normalX: 0, normalY: 1, boundaryT: tNorm };
}
