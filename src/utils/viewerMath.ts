import type { ScreenRect } from '../types/viewer';
import { clampSheetRatioHW } from './documentBounds';

export const VIEWER_FIT_PAGE_MAX_AREA_PX = 2_000_000;
export const VIEWER_HIGH_RES_LONG_SIDE_PX = 3000;
export const VIEWER_HIGH_RES_AREA_PX = 9_000_000;
export const VIEWER_LOW_MEM_LONG_SIDE_PX = 2048;
export const VIEWER_LOW_MEM_AREA_PX = 4_200_000;

export interface FlipTransform {
  offScreen: boolean;
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
}

export function isRectVisibleInViewport(
  rect: ScreenRect | null,
  viewportW: number,
  viewportH: number
): boolean {
  if (!rect) return false;
  if (rect.width <= 4 || rect.height <= 4) return false;
  return (
    rect.left + rect.width > 0 &&
    rect.left < viewportW &&
    rect.top + rect.height > 0 &&
    rect.top < viewportH
  );
}

/**
 * Computes CSS FLIP delta transforming a centered modal (`targetRect`)
 * back to its board item's projected screen rectangle (`originRect`).
 */
export function computeFlipTransform(
  originRect: ScreenRect | null,
  targetRect: ScreenRect,
  viewportW: number,
  viewportH: number
): FlipTransform {
  if (
    !originRect ||
    !isRectVisibleInViewport(originRect, viewportW, viewportH) ||
    targetRect.width <= 0 ||
    targetRect.height <= 0
  ) {
    return {
      offScreen: true,
      translateX: 0,
      translateY: 0,
      scaleX: 0.94,
      scaleY: 0.94,
    };
  }

  const originCx = originRect.left + originRect.width / 2;
  const originCy = originRect.top + originRect.height / 2;
  const targetCx = targetRect.left + targetRect.width / 2;
  const targetCy = targetRect.top + targetRect.height / 2;

  return {
    offScreen: false,
    translateX: originCx - targetCx,
    translateY: originCy - targetCy,
    scaleX: Math.max(0.06, originRect.width / targetRect.width),
    scaleY: Math.max(0.06, originRect.height / targetRect.height),
  };
}

/**
 * Projects a world-space board rectangle (centered at `worldX, worldY`) to viewport pixels.
 */
export function projectItemScreenRect(
  worldX: number,
  worldY: number,
  worldW: number,
  worldH: number,
  projectWorldToScreen: ((x: number, y: number) => { x: number; y: number } | null) | null
): ScreenRect | null {
  if (!projectWorldToScreen) return null;
  const tl = projectWorldToScreen(worldX - worldW / 2, worldY + worldH / 2);
  const br = projectWorldToScreen(worldX + worldW / 2, worldY - worldH / 2);
  if (!tl || !br) return null;

  const left = Math.min(tl.x, br.x);
  const top = Math.min(tl.y, br.y);
  const width = Math.abs(br.x - tl.x);
  const height = Math.abs(br.y - tl.y);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 4 || height < 4) {
    return null;
  }
  return { left, top, width, height };
}

export function computeNoteViewerBoxSize(viewportW: number, viewportH: number): number {
  const smaller = Math.max(240, Math.min(viewportW, viewportH));
  return Math.max(240, Math.min(720, Math.round(smaller * 0.8)));
}

export function computePhotoFitDimensions(
  naturalW: number,
  naturalH: number,
  maxBoxW: number,
  maxBoxH: number
): { width: number; height: number } {
  const nw = Math.max(1, naturalW);
  const nh = Math.max(1, naturalH);
  const scale = Math.min(maxBoxW / nw, maxBoxH / nh);
  return {
    width: Math.max(40, Math.round(nw * scale)),
    height: Math.max(40, Math.round(nh * scale)),
  };
}

/**
 * Enforces maximum photo zoom: at least 1x (Fit), at most 6x Fit and at most 3x native pixel size.
 */
export function computePhotoMaxScale(naturalWidth: number, fitWidth: number): number {
  const nativeCap = (3 * Math.max(1, naturalWidth)) / Math.max(1, fitWidth);
  return Math.max(1, Math.min(6, nativeCap));
}

export function clampPhotoPan(
  panX: number,
  panY: number,
  fitW: number,
  fitH: number,
  scale: number,
  containerW: number,
  containerH: number
): { x: number; y: number } {
  if (scale <= 1.001) return { x: 0, y: 0 };
  const scaledW = fitW * scale;
  const scaledH = fitH * scale;
  const maxPanX = Math.max(0, (scaledW - Math.min(scaledW, Math.min(containerW, fitW * scale))) / 2);
  const boundX = scaledW > containerW ? (scaledW - containerW) / 2 : (scaledW - fitW) / 2;
  const boundY = scaledH > containerH ? (scaledH - containerH) / 2 : (scaledH - fitH) / 2;
  const limitX = Math.max(0, Math.max(maxPanX, boundX));
  const limitY = Math.max(0, boundY);
  return {
    x: Math.max(-limitX, Math.min(limitX, panX)),
    y: Math.max(-limitY, Math.min(limitY, panY)),
  };
}

export function computeWheelZoomAtPointer(params: {
  oldScale: number;
  newScale: number;
  panX: number;
  panY: number;
  pointerOffsetFromCenterX: number;
  pointerOffsetFromCenterY: number;
  fitW: number;
  fitH: number;
  containerW: number;
  containerH: number;
}): { scale: number; panX: number; panY: number } {
  const { oldScale, newScale, panX, panY, pointerOffsetFromCenterX, pointerOffsetFromCenterY } =
    params;
  if (newScale <= 1.001) {
    return { scale: 1, panX: 0, panY: 0 };
  }
  const ratio = newScale / Math.max(0.01, oldScale);
  const nextPanX = pointerOffsetFromCenterX - (pointerOffsetFromCenterX - panX) * ratio;
  const nextPanY = pointerOffsetFromCenterY - (pointerOffsetFromCenterY - panY) * ratio;
  const clamped = clampPhotoPan(
    nextPanX,
    nextPanY,
    params.fitW,
    params.fitH,
    newScale,
    params.containerW,
    params.containerH
  );
  return { scale: newScale, panX: clamped.x, panY: clamped.y };
}

export function togglePhotoDoubleClickZoom(
  currentScale: number,
  maxScale: number
): { scale: number; resetPan: boolean } {
  if (currentScale > 1.05) {
    return { scale: 1, resetPan: true };
  }
  return { scale: Math.max(1, Math.min(maxScale, 2)), resetPan: false };
}

export function computeDocViewerSheetSize(
  firstPageAspectHW: number,
  viewportW: number,
  viewportH: number
): { width: number; height: number } {
  const ratio = clampSheetRatioHW(firstPageAspectHW);
  const maxH = Math.max(220, Math.round(viewportH * 0.88) - 72);
  const maxW = Math.max(220, viewportW - 36);
  let width = maxH / ratio;
  let height = maxH;
  if (width > maxW) {
    width = maxW;
    height = width * ratio;
  }
  return {
    width: Math.max(160, Math.round(width)),
    height: Math.max(160, Math.round(height)),
  };
}

export function computeDocViewerRenderCap(
  viewportW: number,
  deviceMemory?: number
): { maxLongSide: number; maxArea: number } {
  if (viewportW < 768 || (typeof deviceMemory === 'number' && deviceMemory <= 4)) {
    return {
      maxLongSide: VIEWER_LOW_MEM_LONG_SIDE_PX,
      maxArea: VIEWER_LOW_MEM_AREA_PX,
    };
  }
  return {
    maxLongSide: VIEWER_HIGH_RES_LONG_SIDE_PX,
    maxArea: VIEWER_HIGH_RES_AREA_PX,
  };
}

export function computeDocumentViewerRenderSide(
  displayW: number,
  displayH: number,
  zoomScale: number,
  dpr: number,
  viewportW: number,
  deviceMemory?: number,
  isCurrentZoomed = false
): number {
  const desiredLong = Math.max(displayW, displayH) * Math.max(1, dpr) * Math.max(1, zoomScale);
  const cap = isCurrentZoomed
    ? computeDocViewerRenderCap(viewportW, deviceMemory)
    : { maxLongSide: 1600, maxArea: VIEWER_FIT_PAGE_MAX_AREA_PX };

  const aspect = Math.min(displayW, displayH) / Math.max(1, Math.max(displayW, displayH));
  const maxSideFromArea = Math.floor(Math.sqrt(cap.maxArea / Math.max(0.1, aspect)));
  return Math.max(
    1,
    Math.min(cap.maxLongSide, maxSideFromArea, Math.round(desiredLong))
  );
}

/**
 * Computes safe clamped document page index (no wrap-around).
 */
export function clampDocumentPageIndex(nextIndex: number, totalPages: number): number {
  if (totalPages <= 0) return 0;
  return Math.max(0, Math.min(totalPages - 1, Math.round(nextIndex)));
}

export interface DocPageFitMetrics {
  fitPdfScale: number;
  fitWidth: number;
  fitHeight: number;
  minPdfZoom: number;
  maxPdfZoom: number;
}

/**
 * Computes true PDF.js zoom metrics (`pdfScale = 1.0` => 1 PDF pt = 1 CSS px at 72 DPI)
 * for a page with natural point size `ptWidth × ptHeight` inside `availW × availH`.
 */
export function computeDocPageFitMetrics(
  ptWidth: number,
  ptHeight: number,
  availW: number,
  availH: number
): DocPageFitMetrics {
  const safePtW = Math.max(1, Number.isFinite(ptWidth) ? ptWidth : 612);
  const safePtH = Math.max(1, Number.isFinite(ptHeight) ? ptHeight : 792);
  const safeAvailW = Math.max(120, Math.floor(availW));
  const safeAvailH = Math.max(120, Math.floor(availH));

  const fitPdfScale = Math.min(safeAvailW / safePtW, safeAvailH / safePtH);
  const fitWidth = Math.max(1, Math.round(safePtW * fitPdfScale));
  const fitHeight = Math.max(1, Math.round(safePtH * fitPdfScale));

  const minPdfZoom = Math.min(fitPdfScale, 1);
  const maxPdfZoom = Math.min(8, Math.max(fitPdfScale * 4, 3.0));

  return {
    fitPdfScale,
    fitWidth,
    fitHeight,
    minPdfZoom,
    maxPdfZoom,
  };
}

/**
 * Returns clip stage box (`<= availW × availH`) and symmetric pan bounds so:
 * - centered page fills up to the available screen area as zoom increases,
 * - panning reaches every corner cleanly with zero blank void or cropped edges.
 */
export function computeDocClipAndPanBounds(
  cssW: number,
  cssH: number,
  availW: number,
  availH: number
): { clipW: number; clipH: number; maxPanX: number; maxPanY: number } {
  const safeAvailW = Math.max(120, Math.floor(availW));
  const safeAvailH = Math.max(120, Math.floor(availH));
  const safeCssW = Math.max(1, cssW);
  const safeCssH = Math.max(1, cssH);

  const clipW = Math.max(1, Math.min(safeAvailW, Math.round(safeCssW)));
  const clipH = Math.max(1, Math.min(safeAvailH, Math.round(safeCssH)));

  return {
    clipW,
    clipH,
    maxPanX: Math.max(0, (safeCssW - clipW) / 2),
    maxPanY: Math.max(0, (safeCssH - clipH) / 2),
  };
}

export function clampDocPan(
  panX: number,
  panY: number,
  cssW: number,
  cssH: number,
  availW: number,
  availH: number
): { x: number; y: number } {
  const { maxPanX, maxPanY } = computeDocClipAndPanBounds(cssW, cssH, availW, availH);
  return {
    x: Math.max(-maxPanX, Math.min(maxPanX, panX)),
    y: Math.max(-maxPanY, Math.min(maxPanY, panY)),
  };
}

export function computeDocZoomAtPointer(params: {
  oldPdfZoom: number;
  newPdfZoom: number;
  panX: number;
  panY: number;
  pointerOffsetFromCenterX: number;
  pointerOffsetFromCenterY: number;
  ptWidth: number;
  ptHeight: number;
  availW: number;
  availH: number;
}): { pdfZoom: number; panX: number; panY: number } {
  const ratio = params.newPdfZoom / Math.max(0.01, params.oldPdfZoom);
  const rawPanX =
    params.pointerOffsetFromCenterX -
    (params.pointerOffsetFromCenterX - params.panX) * ratio;
  const rawPanY =
    params.pointerOffsetFromCenterY -
    (params.pointerOffsetFromCenterY - params.panY) * ratio;

  const clamped = clampDocPan(
    rawPanX,
    rawPanY,
    params.ptWidth * params.newPdfZoom,
    params.ptHeight * params.newPdfZoom,
    params.availW,
    params.availH
  );

  return {
    pdfZoom: params.newPdfZoom,
    panX: clamped.x,
    panY: clamped.y,
  };
}

/**
 * Returns the exact set of 0-based indices that should remain rendered in memory:
 * current, previous (if >= 0), and next (if < totalPages).
 */
export function getResidentPageIndices(currentIndex: number, totalPages: number): number[] {
  if (totalPages <= 0) return [];
  const c = clampDocumentPageIndex(currentIndex, totalPages);
  const out: number[] = [c];
  if (c - 1 >= 0) out.push(c - 1);
  if (c + 1 < totalPages) out.push(c + 1);
  return out;
}
