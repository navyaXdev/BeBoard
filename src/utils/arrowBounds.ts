import type { BoardBounds } from '../types/board';
import { ARROW_BOARD_MARGIN, type BoardArrow } from '../types/arrow';
import { getArrowBoundingBox } from './arrowPath';

export function getArrowsRequiredEnvelope(
  arrows: ReadonlyArray<BoardArrow>
): { minLeft: number; maxRight: number; minBottom: number; maxTop: number } {
  let minLeft = Infinity;
  let maxRight = -Infinity;
  let minBottom = Infinity;
  let maxTop = -Infinity;

  for (const arrow of arrows) {
    const bb = getArrowBoundingBox(arrow);
    minLeft = Math.min(minLeft, bb.minX - ARROW_BOARD_MARGIN);
    maxRight = Math.max(maxRight, bb.maxX + ARROW_BOARD_MARGIN);
    minBottom = Math.min(minBottom, bb.minY - ARROW_BOARD_MARGIN);
    maxTop = Math.max(maxTop, bb.maxY + ARROW_BOARD_MARGIN);
  }

  return { minLeft, maxRight, minBottom, maxTop };
}

export function isPointNearBoardBounds(
  x: number,
  y: number,
  bounds: BoardBounds
): boolean {
  return (
    x >= bounds.left &&
    x <= bounds.right &&
    y >= bounds.bottom &&
    y <= bounds.top
  );
}
