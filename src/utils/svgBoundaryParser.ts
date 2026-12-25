import type { ConnectorBoundaryPolyline } from '../types/connector';

interface Pt2 {
  x: number;
  y: number;
}

type Matrix2D = [number, number, number, number, number, number]; // [a, b, c, d, e, f]

const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

function mulMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): Pt2 {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function parseTransformAttr(raw: string | undefined): Matrix2D {
  if (!raw) return IDENTITY_MATRIX;
  let cur: Matrix2D = IDENTITY_MATRIX;
  const cmdRe = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;

  while ((match = cmdRe.exec(raw)) !== null) {
    const fn = match[1].toLowerCase();
    const nums = (match[2].match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
    let m: Matrix2D = IDENTITY_MATRIX;

    if (fn === 'translate' && nums.length >= 1) {
      m = [1, 0, 0, 1, nums[0] || 0, nums[1] || 0];
    } else if (fn === 'scale' && nums.length >= 1) {
      const sx = nums[0] || 1;
      const sy = nums.length >= 2 ? nums[1] : sx;
      m = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate' && nums.length >= 1) {
      const rad = ((nums[0] || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (nums.length >= 3) {
        const cx = nums[1] || 0;
        const cy = nums[2] || 0;
        m = mulMatrix([1, 0, 0, 1, cx, cy], mulMatrix([cos, sin, -sin, cos, 0, 0], [1, 0, 0, 1, -cx, -cy]));
      } else {
        m = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fn === 'matrix' && nums.length >= 6) {
      m = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
    }

    cur = mulMatrix(cur, m);
  }
  return cur;
}

function readAttrMap(attrText: string): Map<string, string> {
  const map = new Map<string, string>();
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    map.set(m[1].toLowerCase(), m[2] ?? m[3] ?? '');
  }
  return map;
}

function parseSvgNumberList(raw: string | undefined): number[] {
  if (!raw) return [];
  return (raw.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? [])
    .map(Number)
    .filter((n) => Number.isFinite(n));
}

function sampleSvgArc(
  x0: number,
  y0: number,
  rxRaw: number,
  ryRaw: number,
  xAxisRotDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x: number,
  y: number,
  segments = 14
): Pt2[] {
  if (Math.hypot(x - x0, y - y0) < 1e-6) return [{ x, y }];
  let rx = Math.abs(rxRaw);
  let ry = Math.abs(ryRaw);
  if (rx < 1e-6 || ry < 1e-6) return [{ x, y }];

  const phi = (xAxisRotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x0 - x) / 2;
  const dy2 = (y0 - y) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = rx2 * y1pSq + ry2 * x1pSq;
  const coef = (largeArcFlag !== sweepFlag ? 1 : -1) * Math.sqrt(den > 1e-12 ? num / den : 0);
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (coef * -ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x0 + x) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y0 + y) / 2;

  const angleVec = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len > 1e-12 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const theta1 = angleVec(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = angleVec(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );

  if (sweepFlag === 0 && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweepFlag === 1 && dTheta < 0) dTheta += Math.PI * 2;

  const out: Pt2[] = [];
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const ang = theta1 + dTheta * t;
    const px = rx * Math.cos(ang);
    const py = ry * Math.sin(ang);
    out.push({
      x: cosPhi * px - sinPhi * py + cx,
      y: sinPhi * px + cosPhi * py + cy,
    });
  }
  return out;
}

/**
 * Parses an SVG path `d` attribute into polylines in SVG coordinate space.
 */
export function parseSvgPathD(
  d: string
): Array<{ points: Pt2[]; closed: boolean }> {
  const tokens = d.match(/[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g);
  if (!tokens || tokens.length === 0) return [];

  const subpaths: Array<{ points: Pt2[]; closed: boolean }> = [];
  let curPts: Pt2[] = [];
  let curClosed = false;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevCmd = '';
  let idx = 0;

  const pushCurrent = () => {
    if (curPts.length >= 2) {
      subpaths.push({ points: curPts, closed: curClosed });
    }
    curPts = [];
    curClosed = false;
  };

  const hasNum = () => idx < tokens.length && !/^[a-zA-Z]$/.test(tokens[idx]);
  const nextNum = () => Number(tokens[idx++]);

  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (/^[a-zA-Z]$/.test(tok)) {
      idx++;
      const cmd = tok;

      if (cmd === 'z' || cmd === 'Z') {
        curClosed = true;
        cx = startX;
        cy = startY;
        pushCurrent();
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'M' || cmd === 'm') {
        let first = true;
        while (hasNum()) {
          const nx = nextNum();
          const ny = nextNum();
          if (!Number.isFinite(nx) || !Number.isFinite(ny)) break;
          const ax = cmd === 'm' && !first ? cx + nx : cmd === 'm' && idx > 0 && curPts.length === 0 && subpaths.length > 0 ? cx + nx : cmd === 'm' ? cx + nx : nx;
          const ay = cmd === 'm' && !first ? cy + ny : cmd === 'm' ? cy + ny : ny;
          if (first) {
            pushCurrent();
            cx = ax;
            cy = ay;
            startX = cx;
            startY = cy;
            curPts.push({ x: cx, y: cy });
            first = false;
          } else {
            cx = ax;
            cy = ay;
            curPts.push({ x: cx, y: cy });
          }
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'L' || cmd === 'l') {
        while (hasNum()) {
          const nx = nextNum();
          const ny = nextNum();
          if (!Number.isFinite(nx) || !Number.isFinite(ny)) break;
          cx = cmd === 'l' ? cx + nx : nx;
          cy = cmd === 'l' ? cy + ny : ny;
          if (curPts.length === 0) curPts.push({ x: startX, y: startY });
          curPts.push({ x: cx, y: cy });
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'H' || cmd === 'h') {
        while (hasNum()) {
          const nx = nextNum();
          if (!Number.isFinite(nx)) break;
          cx = cmd === 'h' ? cx + nx : nx;
          if (curPts.length === 0) curPts.push({ x: startX, y: startY });
          curPts.push({ x: cx, y: cy });
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'V' || cmd === 'v') {
        while (hasNum()) {
          const ny = nextNum();
          if (!Number.isFinite(ny)) break;
          cy = cmd === 'v' ? cy + ny : ny;
          if (curPts.length === 0) curPts.push({ x: startX, y: startY });
          curPts.push({ x: cx, y: cy });
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'C' || cmd === 'c') {
        while (hasNum()) {
          const x1r = nextNum();
          const y1r = nextNum();
          const x2r = nextNum();
          const y2r = nextNum();
          const xr = nextNum();
          const yr = nextNum();
          if ([x1r, y1r, x2r, y2r, xr, yr].some((v) => !Number.isFinite(v))) break;
          const rel = cmd === 'c';
          const x1 = rel ? cx + x1r : x1r;
          const y1 = rel ? cy + y1r : y1r;
          const x2 = rel ? cx + x2r : x2r;
          const y2 = rel ? cy + y2r : y2r;
          const x = rel ? cx + xr : xr;
          const y = rel ? cy + yr : yr;
          if (curPts.length === 0) curPts.push({ x: cx, y: cy });
          const steps = 10;
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const mt = 1 - t;
            curPts.push({
              x: mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x,
              y: mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y,
            });
          }
          prevCtrlX = x2;
          prevCtrlY = y2;
          cx = x;
          cy = y;
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'S' || cmd === 's') {
        while (hasNum()) {
          const x2r = nextNum();
          const y2r = nextNum();
          const xr = nextNum();
          const yr = nextNum();
          if ([x2r, y2r, xr, yr].some((v) => !Number.isFinite(v))) break;
          const rel = cmd === 's';
          const hasPrev = /[CcSs]/.test(prevCmd);
          const x1 = hasPrev ? 2 * cx - prevCtrlX : cx;
          const y1 = hasPrev ? 2 * cy - prevCtrlY : cy;
          const x2 = rel ? cx + x2r : x2r;
          const y2 = rel ? cy + y2r : y2r;
          const x = rel ? cx + xr : xr;
          const y = rel ? cy + yr : yr;
          if (curPts.length === 0) curPts.push({ x: cx, y: cy });
          const steps = 10;
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const mt = 1 - t;
            curPts.push({
              x: mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x,
              y: mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y,
            });
          }
          prevCtrlX = x2;
          prevCtrlY = y2;
          cx = x;
          cy = y;
          prevCmd = cmd;
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'Q' || cmd === 'q') {
        while (hasNum()) {
          const x1r = nextNum();
          const y1r = nextNum();
          const xr = nextNum();
          const yr = nextNum();
          if ([x1r, y1r, xr, yr].some((v) => !Number.isFinite(v))) break;
          const rel = cmd === 'q';
          const x1 = rel ? cx + x1r : x1r;
          const y1 = rel ? cy + y1r : y1r;
          const x = rel ? cx + xr : xr;
          const y = rel ? cy + yr : yr;
          if (curPts.length === 0) curPts.push({ x: cx, y: cy });
          const steps = 8;
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const mt = 1 - t;
            curPts.push({
              x: mt * mt * cx + 2 * mt * t * x1 + t * t * x,
              y: mt * mt * cy + 2 * mt * t * y1 + t * t * y,
            });
          }
          prevCtrlX = x1;
          prevCtrlY = y1;
          cx = x;
          cy = y;
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'T' || cmd === 't') {
        while (hasNum()) {
          const xr = nextNum();
          const yr = nextNum();
          if (!Number.isFinite(xr) || !Number.isFinite(yr)) break;
          const rel = cmd === 't';
          const hasPrev = /[QqTt]/.test(prevCmd);
          const x1 = hasPrev ? 2 * cx - prevCtrlX : cx;
          const y1 = hasPrev ? 2 * cy - prevCtrlY : cy;
          const x = rel ? cx + xr : xr;
          const y = rel ? cy + yr : yr;
          if (curPts.length === 0) curPts.push({ x: cx, y: cy });
          const steps = 8;
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const mt = 1 - t;
            curPts.push({
              x: mt * mt * cx + 2 * mt * t * x1 + t * t * x,
              y: mt * mt * cy + 2 * mt * t * y1 + t * t * y,
            });
          }
          prevCtrlX = x1;
          prevCtrlY = y1;
          cx = x;
          cy = y;
          prevCmd = cmd;
        }
        prevCmd = cmd;
        continue;
      }

      if (cmd === 'A' || cmd === 'a') {
        while (hasNum()) {
          const rx = nextNum();
          const ry = nextNum();
          const rot = nextNum();
          const large = nextNum();
          const sweep = nextNum();
          const xr = nextNum();
          const yr = nextNum();
          if ([rx, ry, rot, large, sweep, xr, yr].some((v) => !Number.isFinite(v))) break;
          const rel = cmd === 'a';
          const x = rel ? cx + xr : xr;
          const y = rel ? cy + yr : yr;
          if (curPts.length === 0) curPts.push({ x: cx, y: cy });
          curPts.push(...sampleSvgArc(cx, cy, rx, ry, rot, large ? 1 : 0, sweep ? 1 : 0, x, y));
          cx = x;
          cy = y;
        }
        prevCmd = cmd;
        continue;
      }
    } else {
      idx++;
    }
  }

  pushCurrent();
  return subpaths;
}

const svgBoundaryCache = new Map<string, ConnectorBoundaryPolyline[]>();

const FALLBACK_RECT_POLYLINE: ConnectorBoundaryPolyline[] = [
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

/**
 * Extracts normalized `[-0.5..+0.5]` local boundary polylines (+Y up) from a sanitized Custom SVG asset.
 */
export function extractNormalizedSvgBoundaryPolylines(params: {
  cacheKey: string;
  svgMarkup: string;
  viewBoxMinX: number;
  viewBoxMinY: number;
  viewBoxWidth: number;
  viewBoxHeight: number;
}): ConnectorBoundaryPolyline[] {
  const fullKey = `${params.cacheKey}:${params.viewBoxMinX}:${params.viewBoxMinY}:${params.viewBoxWidth}:${params.viewBoxHeight}`;
  const cached = svgBoundaryCache.get(fullKey);
  if (cached) return cached;

  const vw = params.viewBoxWidth > 1e-6 ? params.viewBoxWidth : 100;
  const vh = params.viewBoxHeight > 1e-6 ? params.viewBoxHeight : 100;

  const tagRe = /<(\/?)([A-Za-z][A-Za-z0-9_.:-]*)([^>]*)>/g;
  const matrixStack: Matrix2D[] = [IDENTITY_MATRIX];
  const tagStack: string[] = [];
  let inDefsDepth = 0;

  const rawPolylines: Array<{ points: Pt2[]; closed: boolean }> = [];
  let totalVertices = 0;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(params.svgMarkup)) !== null) {
    const isClose = m[1] === '/';
    const tag = (m[2].includes(':') ? m[2].split(':')[1] : m[2]).toLowerCase();
    const attrPart = m[3] ?? '';
    const selfClosing = !isClose && attrPart.trimEnd().endsWith('/');

    if (isClose) {
      const popped = tagStack.pop();
      if (popped && ['defs', 'clippath', 'lineargradient', 'radialgradient'].includes(popped)) {
        inDefsDepth = Math.max(0, inDefsDepth - 1);
      }
      if (matrixStack.length > 1) matrixStack.pop();
      continue;
    }

    const attrs = readAttrMap(attrPart);
    const localM = parseTransformAttr(attrs.get('transform'));
    const curM = mulMatrix(matrixStack[matrixStack.length - 1], localM);

    const isDefsTag = ['defs', 'clippath', 'lineargradient', 'radialgradient'].includes(tag);
    if (!selfClosing) {
      tagStack.push(tag);
      matrixStack.push(curM);
      if (isDefsTag) inDefsDepth++;
    }

    if (inDefsDepth > 0 || totalVertices > 1400) continue;

    const addPoly = (pts: Pt2[], closed: boolean) => {
      if (pts.length < 2) return;
      const transformed = pts.map((p) => {
        const tp = applyMatrix(curM, p.x, p.y);
        return {
          x: (tp.x - params.viewBoxMinX) / vw - 0.5,
          y: 0.5 - (tp.y - params.viewBoxMinY) / vh,
        };
      });
      totalVertices += transformed.length;
      rawPolylines.push({ points: transformed, closed });
    };

    if (tag === 'path') {
      const d = attrs.get('d');
      if (d) {
        for (const sp of parseSvgPathD(d)) {
          addPoly(sp.points, sp.closed);
        }
      }
    } else if (tag === 'rect') {
      const rx0 = Number(attrs.get('x') ?? 0) || 0;
      const ry0 = Number(attrs.get('y') ?? 0) || 0;
      const rw = Number(attrs.get('width') ?? 0);
      const rh = Number(attrs.get('height') ?? 0);
      if (rw > 0 && rh > 0) {
        let crx = Number(attrs.get('rx') ?? attrs.get('ry') ?? 0) || 0;
        let cry = Number(attrs.get('ry') ?? attrs.get('rx') ?? 0) || 0;
        crx = Math.min(rw / 2, Math.max(0, crx));
        cry = Math.min(rh / 2, Math.max(0, cry));
        if (crx < 1e-4 && cry < 1e-4) {
          addPoly(
            [
              { x: rx0, y: ry0 },
              { x: rx0 + rw, y: ry0 },
              { x: rx0 + rw, y: ry0 + rh },
              { x: rx0, y: ry0 + rh },
            ],
            true
          );
        } else {
          const pts: Pt2[] = [];
          const steps = 6;
          const addCorner = (cx: number, cy: number, a0: number, a1: number) => {
            for (let i = 0; i <= steps; i++) {
              const a = a0 + ((a1 - a0) * i) / steps;
              pts.push({ x: cx + Math.cos(a) * crx, y: cy + Math.sin(a) * cry });
            }
          };
          addCorner(rx0 + rw - crx, ry0 + cry, -Math.PI / 2, 0);
          addCorner(rx0 + rw - crx, ry0 + rh - cry, 0, Math.PI / 2);
          addCorner(rx0 + crx, ry0 + rh - cry, Math.PI / 2, Math.PI);
          addCorner(rx0 + crx, ry0 + cry, Math.PI, Math.PI * 1.5);
          addPoly(pts, true);
        }
      }
    } else if (tag === 'circle') {
      const ccx = Number(attrs.get('cx') ?? 0) || 0;
      const ccy = Number(attrs.get('cy') ?? 0) || 0;
      const cr = Number(attrs.get('r') ?? 0);
      if (cr > 0) {
        const pts: Pt2[] = [];
        const steps = 40;
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          pts.push({ x: ccx + Math.cos(a) * cr, y: ccy + Math.sin(a) * cr });
        }
        addPoly(pts, true);
      }
    } else if (tag === 'ellipse') {
      const ecx = Number(attrs.get('cx') ?? 0) || 0;
      const ecy = Number(attrs.get('cy') ?? 0) || 0;
      const erx = Number(attrs.get('rx') ?? 0);
      const ery = Number(attrs.get('ry') ?? 0);
      if (erx > 0 && ery > 0) {
        const pts: Pt2[] = [];
        const steps = 44;
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          pts.push({ x: ecx + Math.cos(a) * erx, y: ecy + Math.sin(a) * ery });
        }
        addPoly(pts, true);
      }
    } else if (tag === 'polygon' || tag === 'polyline') {
      const nums = parseSvgNumberList(attrs.get('points'));
      const pts: Pt2[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        pts.push({ x: nums[i], y: nums[i + 1] });
      }
      addPoly(pts, tag === 'polygon');
    } else if (tag === 'line') {
      const x1 = Number(attrs.get('x1') ?? 0) || 0;
      const y1 = Number(attrs.get('y1') ?? 0) || 0;
      const x2 = Number(attrs.get('x2') ?? 0) || 0;
      const y2 = Number(attrs.get('y2') ?? 0) || 0;
      addPoly(
        [
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ],
        false
      );
    }
  }

  const result = rawPolylines.length > 0 ? rawPolylines : FALLBACK_RECT_POLYLINE;
  if (svgBoundaryCache.size > 128) {
    svgBoundaryCache.clear();
  }
  svgBoundaryCache.set(fullKey, result);
  return result;
}
