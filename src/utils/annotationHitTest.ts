import {
  type AnnotationHandleId,
  type BoardAnnotation,
  ROTATE_HANDLE_OFFSET,
} from '../types/drawing';
import {
  buildShapeOutlinePoints,
  computeArrowPathPoints,
  getAnnotationBounds,
  getAnnotationHandles,
} from './annotationGeometry';
import { pointToSegmentDistanceSq } from './eraserEngine';
import { rotatePointAround } from './snapEngine';

function isPointInPolygon(x: number, y: number, pts: ReadonlyArray<{ x: number; y: number }>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Tests interactive resize/endpoint handles for the currently selected annotation.
 */
export function hitTestAnnotationHandle(
  ann: BoardAnnotation,
  worldX: number,
  worldY: number,
  hitRadius = 0.24,
  rotateOffset = ROTATE_HANDLE_OFFSET
): AnnotationHandleId | null {
  const handles = getAnnotationHandles(ann, rotateOffset);
  const rSq = hitRadius * hitRadius;
  let best: AnnotationHandleId | null = null;
  let bestDistSq = rSq;

  for (const h of handles) {
    const dx = worldX - h.x;
    const dy = worldY - h.y;
    const d2 = dx * dx + dy * dy;
    if (d2 <= bestDistSq) {
      bestDistSq = d2;
      best = h.id;
    }
  }
  return best;
}

/**
 * Hit-tests a single annotation at world coordinates `(worldX, worldY)`.
 */
export function hitTestAnnotation(
  ann: BoardAnnotation,
  worldX: number,
  worldY: number,
  tolerance = 0.16
): boolean {
  const b = getAnnotationBounds(ann);
  if (
    worldX < b.minX - tolerance ||
    worldX > b.maxX + tolerance ||
    worldY < b.minY - tolerance ||
    worldY > b.maxY + tolerance
  ) {
    return false;
  }

  if (ann.kind === 'textbox') {
    const rot = ann.rotation ?? 0;
    const p = rot ? rotatePointAround(worldX, worldY, ann.x, ann.y, -rot) : { x: worldX, y: worldY };
    return (
      p.x >= ann.x - ann.width / 2 - tolerance * 0.5 &&
      p.x <= ann.x + ann.width / 2 + tolerance * 0.5 &&
      p.y >= ann.y - ann.height / 2 - tolerance * 0.5 &&
      p.y <= ann.y + ann.height / 2 + tolerance * 0.5
    );
  }

  if (ann.kind === 'freehand') {
    const effR = Math.max(tolerance, ann.size * 0.65 + tolerance * 0.5);
    const effSq = effR * effR;
    if (ann.points.length === 1) {
      const dx = worldX - ann.points[0].x;
      const dy = worldY - ann.points[0].y;
      return dx * dx + dy * dy <= effSq;
    }
    for (let i = 0; i < ann.points.length - 1; i++) {
      const a = ann.points[i];
      const c = ann.points[i + 1];
      if (pointToSegmentDistanceSq(worldX, worldY, a.x, a.y, c.x, c.y).distSq <= effSq) {
        return true;
      }
    }
    return false;
  }

  if (ann.kind === 'arrow') {
    const effR = Math.max(tolerance, ann.strokeWidth * 0.75 + tolerance * 0.6);
    const effSq = effR * effR;
    const pts = computeArrowPathPoints(ann);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const bPt = pts[i + 1];
      if (pointToSegmentDistanceSq(worldX, worldY, a.x, a.y, bPt.x, bPt.y).distSq <= effSq) {
        return true;
      }
    }
    return false;
  }

  // Shape
  const { points, closed } = buildShapeOutlinePoints(ann);
  const effR = Math.max(tolerance, ann.strokeWidth * 0.7 + tolerance * 0.5);
  const effSq = effR * effR;
  const segCount = closed ? points.length : points.length - 1;

  for (let i = 0; i < segCount; i++) {
    const pA = points[i];
    const pB = points[(i + 1) % points.length];
    if (pointToSegmentDistanceSq(worldX, worldY, pA.x, pA.y, pB.x, pB.y).distSq <= effSq) {
      return true;
    }
  }

  if (closed && ann.fillColor !== null && isPointInPolygon(worldX, worldY, points)) {
    return true;
  }

  return false;
}

/**
 * Returns the topmost matching annotation in reverse draw order.
 */
export function pickTopAnnotation(
  annotations: ReadonlyArray<BoardAnnotation>,
  worldX: number,
  worldY: number,
  tolerance = 0.16
): BoardAnnotation | null {
  for (let i = annotations.length - 1; i >= 0; i--) {
    const item = annotations[i];
    if (hitTestAnnotation(item, worldX, worldY, tolerance)) {
      return item;
    }
  }
  return null;
}

/**
 * Selects all annotations whose bounding boxes intersect the marquee selection rectangle.
 */
export function pickAnnotationsInRect(
  annotations: ReadonlyArray<BoardAnnotation>,
  rectMinX: number,
  rectMinY: number,
  rectMaxX: number,
  rectMaxY: number
): string[] {
  const minX = Math.min(rectMinX, rectMaxX);
  const maxX = Math.max(rectMinX, rectMaxX);
  const minY = Math.min(rectMinY, rectMaxY);
  const maxY = Math.max(rectMinY, rectMaxY);

  const ids: string[] = [];
  for (const ann of annotations) {
    const b = getAnnotationBounds(ann);
    const overlaps =
      b.maxX >= minX &&
      b.minX <= maxX &&
      b.maxY >= minY &&
      b.minY <= maxY;
    if (overlaps) {
      ids.push(ann.id);
    }
  }
  return ids;
}
