import { clampNumber, type BoardBounds } from '../types/board';
import {
  DOC_BOARD_MARGIN,
  DOC_DEFAULT_ASPECT_HW,
  DOC_DEFAULT_WIDTH,
  DOC_MAX_ASPECT_HW,
  DOC_MAX_WIDTH,
  DOC_MIN_ASPECT_HW,
  DOC_MIN_WIDTH,
  DOC_TAB_HEIGHT,
  MAX_DOCUMENT_TITLE_CHARS,
  type PinnedDocument,
} from '../types/document';
import type { RequiredBoardEnvelope } from './noteBounds';

export function clampDocumentTitle(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_DOCUMENT_TITLE_CHARS);
}

export function titleFromPdfFilename(filename: string): string {
  const withoutExt = filename.replace(/\.pdf$/i, '');
  const clean = clampDocumentTitle(withoutExt);
  return clean || 'Untitled PDF';
}

export function clampSheetRatioHW(rawHeightOverWidth: number): number {
  if (!Number.isFinite(rawHeightOverWidth) || rawHeightOverWidth <= 0) {
    return DOC_DEFAULT_ASPECT_HW;
  }
  return clampNumber(rawHeightOverWidth, DOC_MIN_ASPECT_HW, DOC_MAX_ASPECT_HW);
}

export interface DocumentStackDimensions {
  width: number;
  height: number;
  tabHeight: number;
  tabWidth: number;
  tabOffsetX: number;
  tabCenterY: number;
}

export function getDocumentStackDimensions(
  width: number,
  firstPageAspectHW: number
): DocumentStackDimensions {
  const ratio = clampSheetRatioHW(firstPageAspectHW);
  const w = Number.isFinite(width) && width > 0 ? width : DOC_DEFAULT_WIDTH;
  const height = w * ratio;
  const tabWidth = Math.min(w * 0.62, Math.max(1.2, w * 0.48));
  return {
    width: w,
    height,
    tabHeight: DOC_TAB_HEIGHT,
    tabWidth,
    tabOffsetX: -w / 2 + tabWidth / 2 + 0.08,
    tabCenterY: height / 2 + DOC_TAB_HEIGHT / 2 - 0.01,
  };
}

/**
 * Computes exact rotated world-space extents around `(0, 0)` including the top-edge manila tab.
 */
export function getDocumentRotatedExtents(
  width: number,
  firstPageAspectHW: number,
  rotationRad: number
): { minDX: number; maxDX: number; minDY: number; maxDY: number } {
  const { width: w, height: h, tabHeight } = getDocumentStackDimensions(
    width,
    firstPageAspectHW
  );
  const hw = w / 2;
  const hh = h / 2;
  const topYWithTab = hh + tabHeight;

  const corners: ReadonlyArray<[number, number]> = [
    [-hw, -hh],
    [hw, -hh],
    [hw, topYWithTab],
    [-hw, topYWithTab],
  ];

  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);

  let minDX = Infinity;
  let maxDX = -Infinity;
  let minDY = Infinity;
  let maxDY = -Infinity;

  for (let i = 0; i < corners.length; i++) {
    const [lx, ly] = corners[i];
    const rx = lx * cos - ly * sin;
    const ry = lx * sin + ly * cos;
    if (rx < minDX) minDX = rx;
    if (rx > maxDX) maxDX = rx;
    if (ry < minDY) minDY = ry;
    if (ry > maxDY) maxDY = ry;
  }

  return { minDX, maxDX, minDY, maxDY };
}

/**
 * Maximum width a document stack with its top manila tab can take without exceeding `bounds`.
 */
export function computeDocumentMaxWidthForBoard(
  bounds: BoardBounds,
  firstPageAspectHW: number,
  rotationRad = 0
): number {
  const ratio = clampSheetRatioHW(firstPageAspectHW);
  const usableW = Math.max(0.6, bounds.right - bounds.left - DOC_BOARD_MARGIN * 2);
  const usableH = Math.max(0.6, bounds.top - bounds.bottom - DOC_BOARD_MARGIN * 2);

  // Account conservatively for slight rotation
  const cos = Math.abs(Math.cos(rotationRad));
  const sin = Math.abs(Math.sin(rotationRad));

  // w * cos + (w * ratio + DOC_TAB_HEIGHT) * sin <= usableW
  const maxWByX =
    (usableW - DOC_TAB_HEIGHT * sin) / Math.max(0.2, cos + ratio * sin);
  // (w * ratio + DOC_TAB_HEIGHT) * cos + w * sin <= usableH
  const maxWByY =
    (usableH - DOC_TAB_HEIGHT * cos) / Math.max(0.2, ratio * cos + sin);

  return Math.max(0.4, Math.min(DOC_MAX_WIDTH, maxWByX, maxWByY));
}

/**
 * Default spawn width shrinks cleanly below 3.4u on small boards like 8x5 so the sheet + tab stay inside the frame.
 */
export function computeDefaultDocumentWidthForBoard(
  bounds: BoardBounds,
  firstPageAspectHW: number,
  rotationRad = 0
): number {
  const maxForBoard = computeDocumentMaxWidthForBoard(
    bounds,
    firstPageAspectHW,
    rotationRad
  );
  if (maxForBoard < DOC_MIN_WIDTH) {
    return maxForBoard;
  }
  return clampNumber(DOC_DEFAULT_WIDTH, DOC_MIN_WIDTH, maxForBoard);
}

export function clampDocumentToBoard(
  x: number,
  y: number,
  width: number,
  firstPageAspectHW: number,
  rotationRad: number,
  bounds: BoardBounds
): { x: number; y: number } {
  const ext = getDocumentRotatedExtents(width, firstPageAspectHW, rotationRad);
  const minX = bounds.left + DOC_BOARD_MARGIN - ext.minDX;
  const maxX = bounds.right - DOC_BOARD_MARGIN - ext.maxDX;
  const minY = bounds.bottom + DOC_BOARD_MARGIN - ext.minDY;
  const maxY = bounds.top - DOC_BOARD_MARGIN - ext.maxDY;

  const clampedX =
    minX > maxX ? (bounds.left + bounds.right) / 2 : clampNumber(x, minX, maxX);
  const clampedY =
    minY > maxY ? (bounds.bottom + bounds.top) / 2 : clampNumber(y, minY, maxY);

  return { x: clampedX, y: clampedY };
}

export function clampDocumentResizeToBoard(
  desiredWidth: number,
  x: number,
  y: number,
  firstPageAspectHW: number,
  rotationRad: number,
  bounds: BoardBounds
): { width: number; x: number; y: number } {
  const maxForBoard = computeDocumentMaxWidthForBoard(
    bounds,
    firstPageAspectHW,
    rotationRad
  );
  const effectiveMin = Math.min(DOC_MIN_WIDTH, maxForBoard);
  const nextWidth = clampNumber(desiredWidth, effectiveMin, maxForBoard);
  const clamped = clampDocumentToBoard(
    x,
    y,
    nextWidth,
    firstPageAspectHW,
    rotationRad,
    bounds
  );
  return { width: nextWidth, x: clamped.x, y: clamped.y };
}

export function getDocumentsRequiredEnvelope(
  docs: ReadonlyArray<PinnedDocument>
): RequiredBoardEnvelope {
  let minLeft = Infinity;
  let maxRight = -Infinity;
  let minBottom = Infinity;
  let maxTop = -Infinity;

  for (const doc of docs) {
    const ext = getDocumentRotatedExtents(
      doc.width,
      doc.firstPageAspect,
      doc.rotation
    );
    minLeft = Math.min(minLeft, doc.x + ext.minDX - DOC_BOARD_MARGIN);
    maxRight = Math.max(maxRight, doc.x + ext.maxDX + DOC_BOARD_MARGIN);
    minBottom = Math.min(minBottom, doc.y + ext.minDY - DOC_BOARD_MARGIN);
    maxTop = Math.max(maxTop, doc.y + ext.maxDY + DOC_BOARD_MARGIN);
  }

  return { minLeft, maxRight, minBottom, maxTop };
}

export function findDocumentSpawnPosition(
  targetX: number,
  targetY: number,
  width: number,
  firstPageAspectHW: number,
  rotationRad: number,
  bounds: BoardBounds,
  existingItems: ReadonlyArray<{ x: number; y: number }>
): { x: number; y: number } {
  const base = clampDocumentToBoard(
    targetX,
    targetY,
    width,
    firstPageAspectHW,
    rotationRad,
    bounds
  );
  const tooClose = (x: number, y: number) =>
    existingItems.some((item) => Math.hypot(item.x - x, item.y - y) < 0.7);

  if (!tooClose(base.x, base.y)) return base;

  for (let ring = 1; ring <= 14; ring++) {
    const step = ring * 0.6;
    for (let angleIdx = 0; angleIdx < 8; angleIdx++) {
      const angle = (angleIdx * Math.PI) / 4;
      const cand = clampDocumentToBoard(
        base.x + Math.cos(angle) * step,
        base.y + Math.sin(angle) * step,
        width,
        firstPageAspectHW,
        rotationRad,
        bounds
      );
      if (!tooClose(cand.x, cand.y)) return cand;
    }
  }

  return base;
}

export const DOCUMENT_DOUBLE_CLICK_WINDOW_MS = 420;

export interface DocumentClickController {
  handlePointerDown: (wasSelected: boolean) => void;
  handlePointerUp: (
    movedPx: number,
    clientX: number,
    clientY: number,
    nowMs?: number
  ) => 'dragged' | 'selected' | 'pending-deselect' | 'opened-viewer';
  handleNativeDoubleClick: (nowMs?: number) => boolean;
  cancelPendingDeselect: () => void;
  hasPendingDeselect: () => boolean;
  dispose: () => void;
}

/**
 * Coordinates single-click select, second-click toggle deselect, drag safety,
 * and double-click / double-tap opening without toolbar flicker or timing races.
 */
export function createDocumentClickController(options: {
  onDeselect: () => void;
  onOpenViewer: () => void;
  delayMs?: number;
  maxMovePx?: number;
}): DocumentClickController {
  const delayMs = options.delayMs ?? DOCUMENT_DOUBLE_CLICK_WINDOW_MS;
  const maxMovePx = options.maxMovePx ?? 8;

  let deselectTimer: ReturnType<typeof setTimeout> | null = null;
  let wasSelectedOnDown = false;
  let lastTap: { time: number; x: number; y: number } | null = null;
  let lastOpenedAt = -Infinity;

  const cancelPendingDeselect = () => {
    if (deselectTimer !== null) {
      clearTimeout(deselectTimer);
      deselectTimer = null;
    }
  };

  const triggerOpenViewer = (nowMs: number): boolean => {
    cancelPendingDeselect();
    lastTap = null;
    if (nowMs - lastOpenedAt < delayMs + 80) {
      return false;
    }
    lastOpenedAt = nowMs;
    options.onOpenViewer();
    return true;
  };

  return {
    handlePointerDown: (wasSelected) => {
      cancelPendingDeselect();
      wasSelectedOnDown = wasSelected;
    },
    handlePointerUp: (movedPx, clientX, clientY, nowMs = performance.now()) => {
      if (movedPx > maxMovePx) {
        cancelPendingDeselect();
        lastTap = null;
        return 'dragged';
      }

      if (
        lastTap &&
        nowMs - lastTap.time < delayMs &&
        Math.hypot(clientX - lastTap.x, clientY - lastTap.y) < 22
      ) {
        triggerOpenViewer(nowMs);
        return 'opened-viewer';
      }

      lastTap = { time: nowMs, x: clientX, y: clientY };

      if (!wasSelectedOnDown) {
        return 'selected';
      }

      deselectTimer = setTimeout(() => {
        deselectTimer = null;
        lastTap = null;
        options.onDeselect();
      }, delayMs);
      return 'pending-deselect';
    },
    handleNativeDoubleClick: (nowMs = performance.now()) => {
      return triggerOpenViewer(nowMs);
    },
    cancelPendingDeselect,
    hasPendingDeselect: () => deselectTimer !== null,
    dispose: () => {
      cancelPendingDeselect();
      lastTap = null;
    },
  };
}
