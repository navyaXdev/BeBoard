import * as THREE from 'three';
import type { BoardBounds } from '../types/board';
import {
  type AnnotationHandleId,
  type ArrowAnnotation,
  type BoardAnnotation,
  DRAWING_BOARD_MARGIN,
  MAX_TEXTBOX_HEIGHT,
  MAX_TEXTBOX_WIDTH,
  MIN_ARROW_LENGTH,
  MIN_SHAPE_SIZE,
  MIN_TEXTBOX_HEIGHT,
  MIN_TEXTBOX_WIDTH,
  ROTATE_HANDLE_OFFSET,
  type ShapeAnnotation,
  type ShapeKind,
  type StrokePoint,
  type TextAnnotation,
} from '../types/drawing';
import { rotatePointAround } from './snapEngine';

export interface WorldBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface HandlePoint {
  id: AnnotationHandleId;
  x: number;
  y: number;
}

function clamp(v: number, min: number, max: number): number {
  return min > max ? (min + max) / 2 : Math.max(min, Math.min(max, v));
}

export function getSafeBoardRect(bounds: BoardBounds, strokePadding = 0): WorldBox {
  const m = DRAWING_BOARD_MARGIN + Math.max(0, strokePadding * 0.5);
  const midX = (bounds.left + bounds.right) / 2;
  const midY = (bounds.bottom + bounds.top) / 2;
  const minX = bounds.left + m;
  const maxX = bounds.right - m;
  const minY = bounds.bottom + m;
  const maxY = bounds.top - m;
  return {
    minX: minX > maxX ? midX : minX,
    maxX: minX > maxX ? midX : maxX,
    minY: minY > maxY ? midY : minY,
    maxY: minY > maxY ? midY : maxY,
  };
}

/**
 * Clamps two world endpoints cleanly inside board boundaries.
 * When `isCircle` is true, locks side delta magnitude cleanly within available board space.
 */
export function clampShapeEndpointsToBoard(
  shape: ShapeKind,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bounds: BoardBounds,
  strokeWidth: number
): { x1: number; y1: number; x2: number; y2: number } {
  const safe = getSafeBoardRect(bounds, strokeWidth);
  const cx1 = clamp(x1, safe.minX, safe.maxX);
  const cy1 = clamp(y1, safe.minY, safe.maxY);
  let cx2 = clamp(x2, safe.minX, safe.maxX);
  let cy2 = clamp(y2, safe.minY, safe.maxY);

  if (shape === 'circle') {
    const dx = cx2 - cx1;
    const dy = cy2 - cy1;
    const sx = dx >= 0 ? 1 : -1;
    const sy = dy >= 0 ? 1 : -1;
    const maxAvailX = sx > 0 ? safe.maxX - cx1 : cx1 - safe.minX;
    const maxAvailY = sy > 0 ? safe.maxY - cy1 : cy1 - safe.minY;
    const desired = Math.max(Math.abs(dx), Math.abs(dy));
    const side = Math.min(desired, maxAvailX, maxAvailY);
    cx2 = cx1 + sx * side;
    cy2 = cy1 + sy * side;
  }

  return { x1: cx1, y1: cy1, x2: cx2, y2: cy2 };
}

export function clampTextBoxRectToBoard(
  x: number,
  y: number,
  width: number,
  height: number,
  bounds: BoardBounds
): { x: number; y: number; width: number; height: number } {
  const safe = getSafeBoardRect(bounds, 0);
  const availW = Math.max(0.2, safe.maxX - safe.minX);
  const availH = Math.max(0.2, safe.maxY - safe.minY);

  const clampedW = Math.min(availW, Math.max(MIN_TEXTBOX_WIDTH, Math.min(MAX_TEXTBOX_WIDTH, width)));
  const clampedH = Math.min(
    availH,
    Math.max(MIN_TEXTBOX_HEIGHT, Math.min(MAX_TEXTBOX_HEIGHT, height))
  );

  const halfW = clampedW / 2;
  const halfH = clampedH / 2;
  return {
    x: clamp(x, safe.minX + halfW, safe.maxX - halfW),
    y: clamp(y, safe.minY + halfH, safe.maxY - halfH),
    width: clampedW,
    height: clampedH,
  };
}

/**
 * Generates polygon outline vertices in world coordinates for a `ShapeAnnotation`, applying any rotation around center.
 */
export function buildShapeOutlinePoints(
  ann: Pick<ShapeAnnotation, 'shape' | 'x1' | 'y1' | 'x2' | 'y2' | 'rotation'>
): {
  points: StrokePoint[];
  closed: boolean;
} {
  if (ann.shape === 'line') {
    return {
      points: [
        { x: ann.x1, y: ann.y1 },
        { x: ann.x2, y: ann.y2 },
      ],
      closed: false,
    };
  }

  const minX = Math.min(ann.x1, ann.x2);
  const maxX = Math.max(ann.x1, ann.x2);
  const minY = Math.min(ann.y1, ann.y2);
  const maxY = Math.max(ann.y1, ann.y2);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = Math.max(0.02, (maxX - minX) / 2);
  const ry = Math.max(0.02, (maxY - minY) / 2);
  const rot = ann.rotation ?? 0;
  const applyRot = (pts: StrokePoint[]): StrokePoint[] =>
    rot ? pts.map((p) => rotatePointAround(p.x, p.y, cx, cy, rot)) : pts;

  if (ann.shape === 'rect') {
    return {
      closed: true,
      points: applyRot([
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ]),
    };
  }

  if (ann.shape === 'triangle') {
    return {
      closed: true,
      points: applyRot([
        { x: cx, y: maxY },
        { x: minX, y: minY },
        { x: maxX, y: minY },
      ]),
    };
  }

  if (ann.shape === 'diamond') {
    return {
      closed: true,
      points: applyRot([
        { x: cx, y: maxY },
        { x: maxX, y: cy },
        { x: cx, y: minY },
        { x: minX, y: cy },
      ]),
    };
  }

  if (ann.shape === 'star') {
    const pts: StrokePoint[] = [];
    const outerRx = rx;
    const outerRy = ry;
    const innerRx = rx * 0.42;
    const innerRy = ry * 0.42;
    for (let i = 0; i < 10; i++) {
      const angle = Math.PI / 2 + (i * Math.PI) / 5;
      const useOuter = i % 2 === 0;
      const sx = useOuter ? outerRx : innerRx;
      const sy = useOuter ? outerRy : innerRy;
      pts.push({
        x: cx + Math.cos(angle) * sx,
        y: cy + Math.sin(angle) * sy,
      });
    }
    return { closed: true, points: applyRot(pts) };
  }

  // circle & ellipse
  const rX = ann.shape === 'circle' ? Math.min(rx, ry) : rx;
  const rY = ann.shape === 'circle' ? Math.min(rx, ry) : ry;
  const segs = 48;
  const pts: StrokePoint[] = [];
  for (let i = 0; i < segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(theta) * rX,
      y: cy + Math.sin(theta) * rY,
    });
  }
  return { closed: true, points: applyRot(pts) };
}

function appendSegmentQuad(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfWidth: number,
  pos: number[],
  norm: number[],
  idx: number[]
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-6) return;
  const nx = (-dy / len) * halfWidth;
  const ny = (dx / len) * halfWidth;

  const base = pos.length / 3;
  pos.push(
    ax + nx, ay + ny, 0,
    ax - nx, ay - ny, 0,
    bx - nx, by - ny, 0,
    bx + nx, by + ny, 0
  );
  for (let i = 0; i < 4; i++) norm.push(0, 0, 1);
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function appendRoundDisc(
  cx: number,
  cy: number,
  radius: number,
  segs: number,
  pos: number[],
  norm: number[],
  idx: number[]
): void {
  const centerIdx = pos.length / 3;
  pos.push(cx, cy, 0);
  norm.push(0, 0, 1);
  for (let s = 0; s <= segs; s++) {
    const a = (s / segs) * Math.PI * 2;
    pos.push(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, 0);
    norm.push(0, 0, 1);
    if (s > 0) {
      idx.push(centerIdx, centerIdx + s, centerIdx + s + 1);
    }
  }
}

/**
 * Builds crisp rounded-join `BufferGeometry` for outlines and straight lines with explicit `+Z` normals.
 */
export function buildPolylineOutlineGeometry(
  points: ReadonlyArray<StrokePoint>,
  closed: boolean,
  strokeWidth: number
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  if (points.length < 2) {
    geom.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    return geom;
  }

  const hw = Math.max(0.005, strokeWidth * 0.5);
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];

  const segCount = closed ? points.length : points.length - 1;
  const joinSegs = points.length <= 12 ? 10 : 5;

  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    appendSegmentQuad(a.x, a.y, b.x, b.y, hw, pos, norm, idx);
  }

  const jointCount = closed ? points.length : points.length;
  for (let i = 0; i < jointCount; i++) {
    appendRoundDisc(points[i].x, points[i].y, hw, joinSegs, pos, norm, idx);
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geom.setIndex(idx);
  geom.computeBoundingSphere();
  return geom;
}

export function buildShapeOutlineGeometry(
  ann: Pick<ShapeAnnotation, 'shape' | 'x1' | 'y1' | 'x2' | 'y2' | 'strokeWidth' | 'rotation'>
): THREE.BufferGeometry {
  const { points, closed } = buildShapeOutlinePoints(ann);
  return buildPolylineOutlineGeometry(points, closed, ann.strokeWidth);
}

/**
 * Builds an optional filled planar `ShapeGeometry` matching closed shape contours.
 * Returns `null` for `line`.
 */
export function buildShapeFillGeometry(
  ann: Pick<ShapeAnnotation, 'shape' | 'x1' | 'y1' | 'x2' | 'y2' | 'rotation'>
): THREE.BufferGeometry | null {
  if (ann.shape === 'line') return null;
  const { points } = buildShapeOutlinePoints(ann);
  if (points.length < 3) return null;

  const shape = new THREE.Shape();
  shape.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i].x, points[i].y);
  }
  shape.closePath();

  const geom = new THREE.ShapeGeometry(shape);
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Builds complete arrow geometry (trimmed shaft + crisp proportional arrowhead) on XY plane with +Z normals.
 * Arrowhead proportions clamp relative to length so short and long arrows look crisp at any zoom.
 */
export function buildArrowGeometry(
  ann: Pick<ArrowAnnotation, 'x1' | 'y1' | 'x2' | 'y2' | 'strokeWidth' | 'headStyle'>
): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  const dx = ann.x2 - ann.x1;
  const dy = ann.y2 - ann.y1;
  const len = Math.hypot(dx, dy);

  if (len <= 1e-5) {
    geom.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
    return geom;
  }

  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const hw = Math.max(0.006, ann.strokeWidth * 0.5);
  const headLength = Math.min(len * 0.48, Math.max(0.18, hw * 6.8));
  const headHalfWidth = Math.max(hw * 2.2, headLength * 0.54);

  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];

  if (ann.headStyle === 'filled') {
    const shaftEndLen = Math.max(0, len - headLength * 0.72);
    const sx = ann.x1 + ux * shaftEndLen;
    const sy = ann.y1 + uy * shaftEndLen;

    appendRoundDisc(ann.x1, ann.y1, hw, 8, pos, norm, idx);
    appendSegmentQuad(ann.x1, ann.y1, sx, sy, hw, pos, norm, idx);

    const baseX = ann.x2 - ux * headLength;
    const baseY = ann.y2 - uy * headLength;

    const tipIdx = pos.length / 3;
    pos.push(
      ann.x2, ann.y2, 0,
      baseX + px * headHalfWidth, baseY + py * headHalfWidth, 0,
      baseX - px * headHalfWidth, baseY - py * headHalfWidth, 0
    );
    for (let i = 0; i < 3; i++) norm.push(0, 0, 1);
    idx.push(tipIdx, tipIdx + 1, tipIdx + 2);
  } else {
    // Open chevron arrow: full shaft with round cap + two angled wing strokes
    appendRoundDisc(ann.x1, ann.y1, hw, 8, pos, norm, idx);
    appendRoundDisc(ann.x2, ann.y2, hw, 8, pos, norm, idx);
    appendSegmentQuad(ann.x1, ann.y1, ann.x2, ann.y2, hw, pos, norm, idx);

    const wing1X = ann.x2 - ux * headLength + px * headHalfWidth;
    const wing1Y = ann.y2 - uy * headLength + py * headHalfWidth;
    const wing2X = ann.x2 - ux * headLength - px * headHalfWidth;
    const wing2Y = ann.y2 - uy * headLength - py * headHalfWidth;

    appendSegmentQuad(wing1X, wing1Y, ann.x2, ann.y2, hw * 0.95, pos, norm, idx);
    appendSegmentQuad(wing2X, wing2Y, ann.x2, ann.y2, hw * 0.95, pos, norm, idx);
    appendRoundDisc(wing1X, wing1Y, hw * 0.95, 6, pos, norm, idx);
    appendRoundDisc(wing2X, wing2Y, hw * 0.95, 6, pos, norm, idx);
  }

  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geom.setIndex(idx);
  geom.computeBoundingSphere();
  return geom;
}

function getRotatedCornerBounds(
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  rot: number,
  pad = 0
): WorldBox {
  if (!rot) {
    return {
      minX: cx - halfW - pad,
      maxX: cx + halfW + pad,
      minY: cy - halfH - pad,
      maxY: cy + halfH + pad,
    };
  }
  const cos = Math.abs(Math.cos(rot));
  const sin = Math.abs(Math.sin(rot));
  const extX = halfW * cos + halfH * sin + pad;
  const extY = halfW * sin + halfH * cos + pad;
  return {
    minX: cx - extX,
    maxX: cx + extX,
    minY: cy - extY,
    maxY: cy + extY,
  };
}

export function getAnnotationBounds(ann: BoardAnnotation): WorldBox {
  if (ann.kind === 'freehand') {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of ann.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    const pad = Math.max(0.04, ann.size * 0.5);
    return {
      minX: minX - pad,
      maxX: maxX + pad,
      minY: minY - pad,
      maxY: maxY + pad,
    };
  }

  if (ann.kind === 'arrow' || (ann.kind === 'shape' && ann.shape === 'line')) {
    const pad =
      ann.kind === 'arrow'
        ? Math.max(0.08, ann.strokeWidth * 1.8)
        : Math.max(0.04, ann.strokeWidth * 0.5);
    return {
      minX: Math.min(ann.x1, ann.x2) - pad,
      maxX: Math.max(ann.x1, ann.x2) + pad,
      minY: Math.min(ann.y1, ann.y2) - pad,
      maxY: Math.max(ann.y1, ann.y2) + pad,
    };
  }

  if (ann.kind === 'shape') {
    const pad = Math.max(0.04, ann.strokeWidth * 0.5);
    const cx = (ann.x1 + ann.x2) / 2;
    const cy = (ann.y1 + ann.y2) / 2;
    const hw = Math.abs(ann.x2 - ann.x1) / 2;
    const hh = Math.abs(ann.y2 - ann.y1) / 2;
    return getRotatedCornerBounds(cx, cy, hw, hh, ann.rotation ?? 0, pad);
  }

  // textbox
  return getRotatedCornerBounds(
    ann.x,
    ann.y,
    ann.width / 2,
    ann.height / 2,
    ann.rotation ?? 0,
    0
  );
}

export function getAnnotationOrientedBox(ann: ShapeAnnotation | TextAnnotation): {
  cx: number;
  cy: number;
  halfW: number;
  halfH: number;
  rotation: number;
  corners: [StrokePoint, StrokePoint, StrokePoint, StrokePoint];
} {
  const cx = ann.kind === 'textbox' ? ann.x : (ann.x1 + ann.x2) / 2;
  const cy = ann.kind === 'textbox' ? ann.y : (ann.y1 + ann.y2) / 2;
  const halfW =
    ann.kind === 'textbox' ? ann.width / 2 : Math.abs(ann.x2 - ann.x1) / 2;
  const halfH =
    ann.kind === 'textbox' ? ann.height / 2 : Math.abs(ann.y2 - ann.y1) / 2;
  const rot = ann.rotation ?? 0;

  const corners: [StrokePoint, StrokePoint, StrokePoint, StrokePoint] = [
    rotatePointAround(cx - halfW, cy + halfH, cx, cy, rot), // nw
    rotatePointAround(cx + halfW, cy + halfH, cx, cy, rot), // ne
    rotatePointAround(cx + halfW, cy - halfH, cx, cy, rot), // se
    rotatePointAround(cx - halfW, cy - halfH, cx, cy, rot), // sw
  ];
  return { cx, cy, halfW, halfH, rotation: rot, corners };
}

export function getAnnotationHandles(
  ann: BoardAnnotation,
  rotateOffset = ROTATE_HANDLE_OFFSET
): HandlePoint[] {
  if (ann.kind === 'freehand') return [];
  if (ann.kind === 'arrow' || (ann.kind === 'shape' && ann.shape === 'line')) {
    return [
      { id: 'start', x: ann.x1, y: ann.y1 },
      { id: 'end', x: ann.x2, y: ann.y2 },
    ];
  }

  const { cx, cy, halfW, halfH, rotation } = getAnnotationOrientedBox(ann);
  const raw: HandlePoint[] = [
    { id: 'nw', x: cx - halfW, y: cy + halfH },
    { id: 'n', x: cx, y: cy + halfH },
    { id: 'ne', x: cx + halfW, y: cy + halfH },
    { id: 'e', x: cx + halfW, y: cy },
    { id: 'se', x: cx + halfW, y: cy - halfH },
    { id: 's', x: cx, y: cy - halfH },
    { id: 'sw', x: cx - halfW, y: cy - halfH },
    { id: 'w', x: cx - halfW, y: cy },
    { id: 'rotate', x: cx, y: cy + halfH + rotateOffset },
  ];

  if (!rotation) return raw;
  return raw.map((h) => {
    const r = rotatePointAround(h.x, h.y, cx, cy, rotation);
    return { id: h.id, x: r.x, y: r.y };
  });
}

export function getGroupBounds(items: ReadonlyArray<BoardAnnotation>): WorldBox | null {
  if (items.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    const b = getAnnotationBounds(item);
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Moves a multi-selection group together cleanly while preserving exact relative offsets inside `bounds`.
 */
export function moveAnnotationsGroupWithinBounds<T extends BoardAnnotation>(
  items: ReadonlyArray<T>,
  dx: number,
  dy: number,
  bounds: BoardBounds
): { items: T[]; clampedDx: number; clampedDy: number } {
  const b = getGroupBounds(items);
  if (!b) return { items: [], clampedDx: 0, clampedDy: 0 };
  const safe = getSafeBoardRect(bounds, 0);
  const minDx = safe.minX - b.minX;
  const maxDx = safe.maxX - b.maxX;
  const minDy = safe.minY - b.minY;
  const maxDy = safe.maxY - b.maxY;

  const cdx = minDx > maxDx ? (minDx + maxDx) / 2 : clamp(dx, minDx, maxDx);
  const cdy = minDy > maxDy ? (minDy + maxDy) / 2 : clamp(dy, minDy, maxDy);

  const moved = items.map((ann) => {
    if (ann.kind === 'freehand') {
      return {
        ...ann,
        points: ann.points.map((p) => ({ x: p.x + cdx, y: p.y + cdy })),
      };
    }
    if (ann.kind === 'shape' || ann.kind === 'arrow') {
      return {
        ...ann,
        x1: ann.x1 + cdx,
        y1: ann.y1 + cdy,
        x2: ann.x2 + cdx,
        y2: ann.y2 + cdy,
      };
    }
    return {
      ...ann,
      x: ann.x + cdx,
      y: ann.y + cdy,
    };
  });

  return { items: moved, clampedDx: cdx, clampedDy: cdy };
}

export function rotateAnnotationToWorldPoint<T extends BoardAnnotation>(
  ann: T,
  worldX: number,
  worldY: number,
  snapTo15Deg = false
): T {
  if (ann.kind === 'freehand' || ann.kind === 'arrow' || (ann.kind === 'shape' && ann.shape === 'line')) {
    return ann;
  }
  const cx = ann.kind === 'textbox' ? ann.x : (ann.x1 + ann.x2) / 2;
  const cy = ann.kind === 'textbox' ? ann.y : (ann.y1 + ann.y2) / 2;
  let angle = Math.atan2(worldY - cy, worldX - cx) - Math.PI / 2;
  if (snapTo15Deg) {
    const step = Math.PI / 12;
    angle = Math.round(angle / step) * step;
  }
  return { ...ann, rotation: angle } as T;
}

export function moveAnnotationWithinBounds<T extends BoardAnnotation>(
  ann: T,
  dx: number,
  dy: number,
  bounds: BoardBounds
): T {
  const b = getAnnotationBounds(ann);
  const safe = getSafeBoardRect(bounds, 0);
  const minDx = safe.minX - b.minX;
  const maxDx = safe.maxX - b.maxX;
  const minDy = safe.minY - b.minY;
  const maxDy = safe.maxY - b.maxY;

  const cdx = minDx > maxDx ? (minDx + maxDx) / 2 : clamp(dx, minDx, maxDx);
  const cdy = minDy > maxDy ? (minDy + maxDy) / 2 : clamp(dy, minDy, maxDy);

  if (ann.kind === 'freehand') {
    return {
      ...ann,
      points: ann.points.map((p) => ({ x: p.x + cdx, y: p.y + cdy })),
    };
  }
  if (ann.kind === 'shape' || ann.kind === 'arrow') {
    return {
      ...ann,
      x1: ann.x1 + cdx,
      y1: ann.y1 + cdy,
      x2: ann.x2 + cdx,
      y2: ann.y2 + cdy,
    };
  }
  return {
    ...ann,
    x: ann.x + cdx,
    y: ann.y + cdy,
  };
}

export function resizeAnnotationWithHandle<T extends BoardAnnotation>(
  ann: T,
  handle: AnnotationHandleId,
  worldX: number,
  worldY: number,
  bounds: BoardBounds
): T {
  if (ann.kind === 'freehand') return ann;

  if (ann.kind === 'arrow' || (ann.kind === 'shape' && ann.shape === 'line')) {
    const sw = ann.strokeWidth;
    const safe = getSafeBoardRect(bounds, sw);
    const nx = clamp(worldX, safe.minX, safe.maxX);
    const ny = clamp(worldY, safe.minY, safe.maxY);

    let x1 = ann.x1;
    let y1 = ann.y1;
    let x2 = ann.x2;
    let y2 = ann.y2;

    if (handle === 'start') {
      x1 = nx;
      y1 = ny;
    } else if (handle === 'end') {
      x2 = nx;
      y2 = ny;
    }

    const minLen = ann.kind === 'arrow' ? MIN_ARROW_LENGTH : MIN_SHAPE_SIZE;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < minLen) {
      if (len > 1e-5) {
        const scale = minLen / len;
        if (handle === 'start') {
          x1 = clamp(x2 - (x2 - x1) * scale, safe.minX, safe.maxX);
          y1 = clamp(y2 - (y2 - y1) * scale, safe.minY, safe.maxY);
        } else {
          x2 = clamp(x1 + (x2 - x1) * scale, safe.minX, safe.maxX);
          y2 = clamp(y1 + (y2 - y1) * scale, safe.minY, safe.maxY);
        }
      } else {
        return ann;
      }
    }

    return { ...ann, x1, y1, x2, y2 };
  }

  if (ann.kind === 'shape') {
    const rot = ann.rotation ?? 0;
    const minX = Math.min(ann.x1, ann.x2);
    const maxX = Math.max(ann.x1, ann.x2);
    const minY = Math.min(ann.y1, ann.y2);
    const maxY = Math.max(ann.y1, ann.y2);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const curW = Math.max(MIN_SHAPE_SIZE, maxX - minX);
    const curH = Math.max(MIN_SHAPE_SIZE, maxY - minY);

    const localP = rotatePointAround(worldX, worldY, cx, cy, -rot);
    const safe = getSafeBoardRect(bounds, ann.strokeWidth);

    const movesWest = handle === 'nw' || handle === 'w' || handle === 'sw';
    const movesEast = handle === 'ne' || handle === 'e' || handle === 'se';
    const movesNorth = handle === 'nw' || handle === 'n' || handle === 'ne';
    const movesSouth = handle === 'sw' || handle === 's' || handle === 'se';

    let newMinX = movesWest ? Math.min(maxX - MIN_SHAPE_SIZE, localP.x) : minX;
    let newMaxX = movesEast ? Math.max(minX + MIN_SHAPE_SIZE, localP.x) : maxX;
    let newMinY = movesSouth ? Math.min(maxY - MIN_SHAPE_SIZE, localP.y) : minY;
    let newMaxY = movesNorth ? Math.max(minY + MIN_SHAPE_SIZE, localP.y) : maxY;

    if (!rot) {
      newMinX = Math.max(safe.minX, newMinX);
      newMaxX = Math.min(safe.maxX, newMaxX);
      newMinY = Math.max(safe.minY, newMinY);
      newMaxY = Math.min(safe.maxY, newMaxY);
    }

    let nextW = Math.max(MIN_SHAPE_SIZE, newMaxX - newMinX);
    let nextH = Math.max(MIN_SHAPE_SIZE, newMaxY - newMinY);

    if (ann.shape === 'circle') {
      const side =
        movesWest || movesEast
          ? movesNorth || movesSouth
            ? Math.max(nextW, nextH)
            : nextW
          : nextH;
      nextW = side;
      nextH = side;
      if (movesWest) newMinX = newMaxX - side;
      else if (movesEast) newMaxX = newMinX + side;
      else {
        newMinX = cx - side / 2;
        newMaxX = cx + side / 2;
      }
      if (movesSouth) newMinY = newMaxY - side;
      else if (movesNorth) newMaxY = newMinY + side;
      else {
        newMinY = cy - side / 2;
        newMaxY = cy + side / 2;
      }
    }

    const nextCxLocal = movesWest || movesEast ? (newMinX + newMaxX) / 2 : cx;
    const nextCyLocal = movesSouth || movesNorth ? (newMinY + newMaxY) / 2 : cy;
    const rotatedCenter = rot
      ? rotatePointAround(nextCxLocal, nextCyLocal, cx, cy, rot)
      : { x: nextCxLocal, y: nextCyLocal };

    const clampedCx = clamp(
      rotatedCenter.x,
      safe.minX + nextW / 2,
      safe.maxX - nextW / 2
    );
    const clampedCy = clamp(
      rotatedCenter.y,
      safe.minY + nextH / 2,
      safe.maxY - nextH / 2
    );

    if (nextW === curW && nextH === curH && clampedCx === cx && clampedCy === cy) {
      return ann;
    }

    return {
      ...ann,
      x1: clampedCx - nextW / 2,
      y1: clampedCy - nextH / 2,
      x2: clampedCx + nextW / 2,
      y2: clampedCy + nextH / 2,
    };
  }

  // textbox (edge + corner handles, rotation aware)
  const tb = ann as TextAnnotation;
  const rot = tb.rotation ?? 0;
  const minX = tb.x - tb.width / 2;
  const maxX = tb.x + tb.width / 2;
  const minY = tb.y - tb.height / 2;
  const maxY = tb.y + tb.height / 2;

  const localP = rotatePointAround(worldX, worldY, tb.x, tb.y, -rot);
  const safe = getSafeBoardRect(bounds, 0);

  const movesWest = handle === 'nw' || handle === 'w' || handle === 'sw';
  const movesEast = handle === 'ne' || handle === 'e' || handle === 'se';
  const movesNorth = handle === 'nw' || handle === 'n' || handle === 'ne';
  const movesSouth = handle === 'sw' || handle === 's' || handle === 'se';

  let newMinX = movesWest
    ? Math.max(maxX - MAX_TEXTBOX_WIDTH, Math.min(maxX - MIN_TEXTBOX_WIDTH, localP.x))
    : minX;
  let newMaxX = movesEast
    ? Math.min(minX + MAX_TEXTBOX_WIDTH, Math.max(minX + MIN_TEXTBOX_WIDTH, localP.x))
    : maxX;
  let newMinY = movesSouth
    ? Math.max(maxY - MAX_TEXTBOX_HEIGHT, Math.min(maxY - MIN_TEXTBOX_HEIGHT, localP.y))
    : minY;
  let newMaxY = movesNorth
    ? Math.min(minY + MAX_TEXTBOX_HEIGHT, Math.max(minY + MIN_TEXTBOX_HEIGHT, localP.y))
    : maxY;

  if (!rot) {
    if (movesWest) newMinX = Math.max(safe.minX, newMinX);
    if (movesEast) newMaxX = Math.min(safe.maxX, newMaxX);
    if (movesSouth) newMinY = Math.max(safe.minY, newMinY);
    if (movesNorth) newMaxY = Math.min(safe.maxY, newMaxY);
  }

  const nextW = Math.max(MIN_TEXTBOX_WIDTH, Math.min(MAX_TEXTBOX_WIDTH, newMaxX - newMinX));
  const nextH = Math.max(MIN_TEXTBOX_HEIGHT, Math.min(MAX_TEXTBOX_HEIGHT, newMaxY - newMinY));

  const nextCxLocal = movesWest || movesEast ? (newMinX + newMaxX) / 2 : tb.x;
  const nextCyLocal = movesSouth || movesNorth ? (newMinY + newMaxY) / 2 : tb.y;
  const rotatedCenter = rot
    ? rotatePointAround(nextCxLocal, nextCyLocal, tb.x, tb.y, rot)
    : { x: nextCxLocal, y: nextCyLocal };

  const clampedCx = clamp(
    rotatedCenter.x,
    safe.minX + nextW / 2,
    safe.maxX - nextW / 2
  );
  const clampedCy = clamp(
    rotatedCenter.y,
    safe.minY + nextH / 2,
    safe.maxY - nextH / 2
  );

  return {
    ...tb,
    x: clampedCx,
    y: clampedCy,
    width: nextW,
    height: nextH,
  } as T;
}
