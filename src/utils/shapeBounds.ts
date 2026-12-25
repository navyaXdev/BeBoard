import type { BoardBounds } from '../types/board';
import {
  type BoardShape,
  MAX_SHAPE_EXTENT,
  MIN_SHAPE_EXTENT,
  SHAPE_BOARD_MARGIN,
} from '../types/shape';

export function getRotatedShapeHalfExtents(
  width: number,
  height: number,
  rotationRad: number
): { halfW: number; halfH: number } {
  const hw = width / 2;
  const hh = height / 2;
  const cos = Math.abs(Math.cos(rotationRad));
  const sin = Math.abs(Math.sin(rotationRad));
  return {
    halfW: hw * cos + hh * sin,
    halfH: hw * sin + hh * cos,
  };
}

export function clampShapeToBoard(
  x: number,
  y: number,
  width: number,
  height: number,
  rotationRad: number,
  bounds: BoardBounds
): { x: number; y: number } {
  const ext = getRotatedShapeHalfExtents(width, height, rotationRad);
  const minX = bounds.left + ext.halfW + SHAPE_BOARD_MARGIN;
  const maxX = bounds.right - ext.halfW - SHAPE_BOARD_MARGIN;
  const minY = bounds.bottom + ext.halfH + SHAPE_BOARD_MARGIN;
  const maxY = bounds.top - ext.halfH - SHAPE_BOARD_MARGIN;

  return {
    x: minX > maxX ? (bounds.left + bounds.right) / 2 : Math.max(minX, Math.min(maxX, x)),
    y: minY > maxY ? (bounds.bottom + bounds.top) / 2 : Math.max(minY, Math.min(maxY, y)),
  };
}

export function clampShapeSizeToBoard(
  x: number,
  y: number,
  desiredWidth: number,
  desiredHeight: number,
  rotationRad: number,
  bounds: BoardBounds,
  lockAspect: boolean,
  aspectRatio: number
): { width: number; height: number; x: number; y: number } {
  const maxAvailW = Math.max(
    MIN_SHAPE_EXTENT,
    bounds.right - bounds.left - SHAPE_BOARD_MARGIN * 2
  );
  const maxAvailH = Math.max(
    MIN_SHAPE_EXTENT,
    bounds.top - bounds.bottom - SHAPE_BOARD_MARGIN * 2
  );

  let width = Math.max(
    MIN_SHAPE_EXTENT,
    Math.min(MAX_SHAPE_EXTENT, maxAvailW, desiredWidth)
  );
  let height = Math.max(
    MIN_SHAPE_EXTENT,
    Math.min(MAX_SHAPE_EXTENT, maxAvailH, desiredHeight)
  );

  if (lockAspect && aspectRatio > 0) {
    height = width / aspectRatio;
    if (height > Math.min(MAX_SHAPE_EXTENT, maxAvailH)) {
      height = Math.min(MAX_SHAPE_EXTENT, maxAvailH);
      width = height * aspectRatio;
    }
    if (height < MIN_SHAPE_EXTENT) {
      height = MIN_SHAPE_EXTENT;
      width = Math.min(Math.min(MAX_SHAPE_EXTENT, maxAvailW), height * aspectRatio);
    }
  }

  // Account for rotated bounding box fit inside board bounds
  const ext = getRotatedShapeHalfExtents(width, height, rotationRad);
  const scaleDown = Math.min(
    1,
    ext.halfW > 0 ? (maxAvailW * 0.5) / ext.halfW : 1,
    ext.halfH > 0 ? (maxAvailH * 0.5) / ext.halfH : 1
  );
  if (scaleDown < 1) {
    width = Math.max(MIN_SHAPE_EXTENT, width * scaleDown);
    height = Math.max(MIN_SHAPE_EXTENT, height * scaleDown);
  }

  const clampedPos = clampShapeToBoard(x, y, width, height, rotationRad, bounds);
  return {
    width,
    height,
    x: clampedPos.x,
    y: clampedPos.y,
  };
}

export function findShapeSpawnPosition(
  targetX: number,
  targetY: number,
  width: number,
  height: number,
  rotationRad: number,
  bounds: BoardBounds,
  occupied: ReadonlyArray<{ x: number; y: number }>
): { x: number; y: number } {
  const base = clampShapeToBoard(targetX, targetY, width, height, rotationRad, bounds);
  const collides = (cx: number, cy: number) =>
    occupied.some((o) => Math.hypot(o.x - cx, o.y - cy) < 0.35);

  if (!collides(base.x, base.y)) return base;

  const offsets = [
    [0.5, -0.5],
    [-0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
    [1.0, -0.8],
    [-1.0, -0.8],
  ];
  for (const [dx, dy] of offsets) {
    const candidate = clampShapeToBoard(
      base.x + dx,
      base.y + dy,
      width,
      height,
      rotationRad,
      bounds
    );
    if (!collides(candidate.x, candidate.y)) {
      return candidate;
    }
  }
  return base;
}

export function getShapeBoundsExtentForBoard(shape: BoardShape): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  const ext = getRotatedShapeHalfExtents(shape.width, shape.height, shape.rotation);
  return {
    minX: shape.x - ext.halfW - SHAPE_BOARD_MARGIN,
    maxX: shape.x + ext.halfW + SHAPE_BOARD_MARGIN,
    minY: shape.y - ext.halfH - SHAPE_BOARD_MARGIN,
    maxY: shape.y + ext.halfH + SHAPE_BOARD_MARGIN,
  };
}
