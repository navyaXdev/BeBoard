import { describe, expect, it } from 'vitest';
import { computeSafePageRenderScale } from './pdfLoader';
import {
  VIEWER_FIT_PAGE_MAX_AREA_PX,
  VIEWER_HIGH_RES_AREA_PX,
  VIEWER_HIGH_RES_LONG_SIDE_PX,
  VIEWER_LOW_MEM_AREA_PX,
  VIEWER_LOW_MEM_LONG_SIDE_PX,
  clampDocPan,
  clampDocumentPageIndex,
  clampPhotoPan,
  computeDocClipAndPanBounds,
  computeDocPageFitMetrics,
  computeDocViewerRenderCap,
  computeDocViewerSheetSize,
  computeDocZoomAtPointer,
  computeDocumentViewerRenderSide,
  computeFlipTransform,
  computeNoteViewerBoxSize,
  computePhotoFitDimensions,
  computePhotoMaxScale,
  computeWheelZoomAtPointer,
  getResidentPageIndices,
  isRectVisibleInViewport,
  projectItemScreenRect,
  togglePhotoDoubleClickZoom,
} from './viewerMath';

describe('viewerMath: FLIP rectangle and visibility', () => {
  it('computes accurate translation and scale delta for visible board items', () => {
    const origin = { left: 100, top: 80, width: 200, height: 150 };
    const target = { left: 300, top: 200, width: 600, height: 450 };
    const flip = computeFlipTransform(origin, target, 1280, 800);

    expect(flip.offScreen).toBe(false);
    // origin center: (200, 155), target center: (600, 425)
    expect(flip.translateX).toBe(-400);
    expect(flip.translateY).toBe(-270);
    expect(flip.scaleX).toBeCloseTo(200 / 600, 4);
    expect(flip.scaleY).toBeCloseTo(150 / 450, 4);
  });

  it('falls back gracefully to subtle fade+scale when item is off-screen or null', () => {
    const target = { left: 300, top: 200, width: 600, height: 450 };
    expect(computeFlipTransform(null, target, 1280, 800)).toEqual({
      offScreen: true,
      translateX: 0,
      translateY: 0,
      scaleX: 0.94,
      scaleY: 0.94,
    });
    expect(
      computeFlipTransform({ left: 1500, top: 200, width: 120, height: 120 }, target, 1280, 800)
        .offScreen
    ).toBe(true);
    expect(isRectVisibleInViewport({ left: -200, top: 100, width: 150, height: 150 }, 1280, 800)).toBe(
      false
    );
  });

  it('projects world bounds to screen rectangle via camera projector', () => {
    const rect = projectItemScreenRect(1, 2, 4, 2, (x, y) => ({
      x: 500 + x * 40,
      y: 400 - y * 40,
    }));
    expect(rect).toEqual({
      left: 500 - 40,
      top: 400 - 3 * 40,
      width: 160,
      height: 80,
    });
    expect(projectItemScreenRect(0, 0, 2, 2, null)).toBeNull();
  });

  it('keeps Note viewer size at ~80% of smaller viewport side capped at 720px', () => {
    expect(computeNoteViewerBoxSize(1440, 900)).toBe(720);
    expect(computeNoteViewerBoxSize(375, 667)).toBe(300);
  });
});

describe('viewerMath: photo zoom, pan clamp, and double-click toggle', () => {
  it('caps photo zoom at min(6x Fit, 3x native pixel width) and never below 1x', () => {
    // High-res image: 4000px native, fit 500px -> native cap 24x, clamped to 6x
    expect(computePhotoMaxScale(4000, 500)).toBe(6);
    // Low-res image: 400px native, fit 600px -> 3 * 400 / 600 = 2x
    expect(computePhotoMaxScale(400, 600)).toBeCloseTo(2, 4);
    // Tiny thumbnail: 100px native, fit 500px -> never < 1x
    expect(computePhotoMaxScale(100, 500)).toBe(1);
  });

  it('computes fit box preserving aspect ratio inside viewer frame', () => {
    expect(computePhotoFitDimensions(1600, 800, 800, 600)).toEqual({
      width: 800,
      height: 400,
    });
    expect(computePhotoFitDimensions(800, 1600, 800, 600)).toEqual({
      width: 300,
      height: 600,
    });
  });

  it('clamps pan to image edges when zoomed and resets to (0,0) at Fit', () => {
    expect(clampPhotoPan(120, -90, 600, 400, 1, 800, 600)).toEqual({ x: 0, y: 0 });
    const clamped = clampPhotoPan(2000, -2000, 600, 400, 2, 800, 600);
    expect(clamped.x).toBe(200); // (1200 - 800) / 2
    expect(clamped.y).toBe(-100); // (800 - 600) / 2
  });

  it('anchors wheel zoom around pointer and toggles Fit <-> 2x cleanly', () => {
    const zIn = computeWheelZoomAtPointer({
      oldScale: 1,
      newScale: 2,
      panX: 0,
      panY: 0,
      pointerOffsetFromCenterX: 100,
      pointerOffsetFromCenterY: -50,
      fitW: 600,
      fitH: 400,
      containerW: 800,
      containerH: 600,
    });
    expect(zIn.scale).toBe(2);
    expect(zIn.panX).toBe(-100);
    expect(zIn.panY).toBe(50);

    expect(togglePhotoDoubleClickZoom(1, 4)).toEqual({ scale: 2, resetPan: false });
    expect(togglePhotoDoubleClickZoom(2, 4)).toEqual({ scale: 1, resetPan: true });
    expect(togglePhotoDoubleClickZoom(1, 1.5)).toEqual({ scale: 1.5, resetPan: false });
  });
});

describe('viewerMath: document viewer caps, bounds, and 3-page residency', () => {
  it('clamps document page index without wrapping around', () => {
    expect(clampDocumentPageIndex(-1, 5)).toBe(0);
    expect(clampDocumentPageIndex(0, 5)).toBe(0);
    expect(clampDocumentPageIndex(2, 5)).toBe(2);
    expect(clampDocumentPageIndex(99, 5)).toBe(4);
    expect(clampDocumentPageIndex(3, 0)).toBe(0);
  });

  it('keeps strictly current, prev, and next pages resident (max 3 pages)', () => {
    expect(getResidentPageIndices(0, 5)).toEqual([0, 1]);
    expect(getResidentPageIndices(2, 5)).toEqual([2, 1, 3]);
    expect(getResidentPageIndices(4, 5)).toEqual([4, 3]);
    expect(getResidentPageIndices(0, 1)).toEqual([0]);
  });

  it('applies desktop vs small-screen/low-RAM caps for zoomed current page and 2M cap for Fit', () => {
    expect(computeDocViewerRenderCap(1440, 8)).toEqual({
      maxLongSide: VIEWER_HIGH_RES_LONG_SIDE_PX,
      maxArea: VIEWER_HIGH_RES_AREA_PX,
    });
    expect(computeDocViewerRenderCap(375, 8)).toEqual({
      maxLongSide: VIEWER_LOW_MEM_LONG_SIDE_PX,
      maxArea: VIEWER_LOW_MEM_AREA_PX,
    });
    expect(computeDocViewerRenderCap(1440, 4)).toEqual({
      maxLongSide: VIEWER_LOW_MEM_LONG_SIDE_PX,
      maxArea: VIEWER_LOW_MEM_AREA_PX,
    });

    // Fit pages never exceed ~2M px area
    const fitSide = computeDocumentViewerRenderSide(600, 800, 1, 2, 1440, 8, false);
    expect(fitSide).toBeLessThanOrEqual(1600);
    expect(fitSide * (fitSide * (600 / 800))).toBeLessThanOrEqual(VIEWER_FIT_PAGE_MAX_AREA_PX + 2000);

    // Zoomed low-RAM stays <= 2048px
    const lowMemZoomSide = computeDocumentViewerRenderSide(600, 800, 4, 2, 1440, 4, true);
    expect(lowMemZoomSide).toBeLessThanOrEqual(2048);

    // Zoomed desktop allows up to 3000px
    const desktopZoomSide = computeDocumentViewerRenderSide(600, 800, 3, 2, 1440, 8, true);
    expect(desktopZoomSide).toBeGreaterThan(2048);
    expect(desktopZoomSide).toBeLessThanOrEqual(3000);
  });

  it('fits single-page sheet inside viewport across extreme clamped aspect ratios (0.4..2.5)', () => {
    const wide = computeDocViewerSheetSize(0.2, 1280, 800);
    expect(wide.height / wide.width).toBeCloseTo(0.4, 1);
    expect(wide.width).toBeLessThanOrEqual(1280 - 36);

    const tall = computeDocViewerSheetSize(4.0, 1280, 800);
    expect(tall.height / tall.width).toBeCloseTo(2.5, 1);
    expect(tall.height).toBeLessThanOrEqual(800);
  });
});

describe('viewerMath: true PDF scale (100% = scale 1), 4-corner pan, and pdfLoader cap', () => {
  it('computes true 100% = PDF scale 1.0 (1pt = 1px) independently of Fit scale for any aspect', () => {
    // Letter 612x792 on 1200x680 available content slot
    const letter = computeDocPageFitMetrics(612, 792, 1200, 680);
    expect(letter.fitHeight).toBe(680);
    expect(letter.fitWidth).toBe(Math.round(612 * (680 / 792)));
    expect(letter.fitPdfScale).toBeCloseTo(680 / 792, 4);
    // 100% = 612x792 CSS px (pdfZoom = 1), 200% = 1224x1584 CSS px (pdfZoom = 2)
    expect(letter.maxPdfZoom).toBeGreaterThanOrEqual(3);

    // Landscape 842x595 (A4 landscape) on 1000x700 -> fits height 700, width 842*(700/595) = 991
    const land = computeDocPageFitMetrics(842, 595, 1000, 700);
    expect(land.fitWidth).toBe(Math.round(Math.min(1000, 842 * (700 / 595))));
    expect(land.fitHeight).toBe(700);
  });

  it('expands clip stage to available area and allows full 4-corner pan without blank voids', () => {
    // Small portrait Fit sheet (525x680) inside 1200x680 slot zoomed to 150% (918x1188)
    const bounds = computeDocClipAndPanBounds(918, 1188, 1200, 680);
    // Clip stage expands to cssW=918 horizontally (<=1200) and availH=680 vertically!
    expect(bounds.clipW).toBe(918);
    expect(bounds.clipH).toBe(680);
    expect(bounds.maxPanX).toBe(0); // Centered completely without horizontal clipping or void
    expect(bounds.maxPanY).toBe(254); // (1188 - 680) / 2 reaches top & bottom edges flush

    // At 250% (1530x1980) inside 1200x680: both axes overflow -> all 4 corners reachable
    const zoomed = computeDocClipAndPanBounds(1530, 1980, 1200, 680);
    expect(zoomed.clipW).toBe(1200);
    expect(zoomed.clipH).toBe(680);
    expect(zoomed.maxPanX).toBe(165); // (1530 - 1200) / 2
    expect(zoomed.maxPanY).toBe(650); // (1980 - 680) / 2

    const corner = clampDocPan(9999, -9999, 1530, 1980, 1200, 680);
    expect(corner).toEqual({ x: 165, y: -650 });
  });

  it('anchors wheel zoom around cursor pointer and clamps inside document bounds', () => {
    const res = computeDocZoomAtPointer({
      oldPdfZoom: 1,
      newPdfZoom: 2,
      panX: 0,
      panY: 0,
      pointerOffsetFromCenterX: 120,
      pointerOffsetFromCenterY: -80,
      ptWidth: 612,
      ptHeight: 792,
      availW: 1000,
      availH: 700,
    });
    expect(res.pdfZoom).toBe(2);
    expect(res.panX).toBe(-112); // -(120) clamped to maxPanX = (1224 - 1000)/2 = 112
    expect(res.panY).toBe(80); // maxPanY = (1584 - 700)/2 = 442
  });

  it('allows 3000px / 9M px viewer renders when explicitly capped while keeping 2048px board defaults', () => {
    const defaultCap = computeSafePageRenderScale(612, 792, 2800);
    expect(Math.max(defaultCap.width, defaultCap.height)).toBeLessThanOrEqual(2048);

    const desktopCap = computeSafePageRenderScale(612, 792, 2800, 3000, 9_000_000);
    expect(Math.max(desktopCap.width, desktopCap.height)).toBe(2800);
    expect(desktopCap.width * desktopCap.height).toBeLessThanOrEqual(9_000_000);
  });
});
