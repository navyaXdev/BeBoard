import { useDocumentsStore } from '../store/useDocumentsStore';
import { usePhotosStore } from '../store/usePhotosStore';

/**
 * Explicit z-index range for Drei `<Html>` floating item toolbars so they
 * remain strictly below HUD bars (`z-20`), drawers (`z-30`), popovers (`z-40`),
 * modal dialogs (`z-50` / `z-[60]`), and full-screen viewers (`z-[70]`).
 */
export const FLOATING_TOOLBAR_Z_INDEX_RANGE: [number, number] = [18, 0];

export interface FloatingToolbarDialogState {
  isDocumentsDialogOpen: boolean;
  hasPickerSession: boolean;
  confirmDeleteStackId: string | null;
  confirmDeleteFileId: string | null;
  confirmDeletePhotoId: string | null;
}

export interface FloatingToolbarSuppressionState extends FloatingToolbarDialogState {
  isViewerOpen: boolean;
}

/**
 * Returns true when any blocking modal dialog is open:
 * DocumentsDialog, PagePickerDialog, DocumentDeleteDialog (stack or file),
 * or PhotoDeleteDialog.
 */
export function isAnyModalDialogOpen(state: FloatingToolbarDialogState): boolean {
  return (
    state.isDocumentsDialogOpen ||
    state.hasPickerSession ||
    state.confirmDeleteStackId !== null ||
    state.confirmDeleteFileId !== null ||
    state.confirmDeletePhotoId !== null
  );
}

/**
 * Determines whether a board item's floating `<Html>` toolbar must be hidden.
 */
export function shouldHideFloatingToolbar(
  state: FloatingToolbarSuppressionState
): boolean {
  return state.isViewerOpen || isAnyModalDialogOpen(state);
}

/**
 * Reads derived boolean flags for whether any blocking modal dialog is open.
 * Uses primitive boolean Zustand selectors so items do not re-render on unrelated store updates.
 */
export function useIsAnyDialogOpen(): boolean {
  const isDocDialogOpen = useDocumentsStore(
    (s) =>
      s.isDocumentsDialogOpen ||
      s.pickerSession !== null ||
      s.confirmDeleteStackId !== null ||
      s.confirmDeleteFileId !== null
  );
  const isPhotoDeleteOpen = usePhotosStore(
    (s) => s.confirmDeletePhotoId !== null
  );
  return isDocDialogOpen || isPhotoDeleteOpen;
}

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface BadgePlacementInput {
  viewportWidth: number;
  viewportHeight: number;
  badgeWidth: number;
  badgeHeight: number;
  itemTopLeft: { x: number; y: number };
  itemBottomLeft: { x: number; y: number };
  itemBottomRight?: { x: number; y: number };
  avoidRects: ReadonlyArray<ScreenRect>;
  gap?: number;
  marginX?: number;
  marginTop?: number;
  marginBottom?: number;
}

function clampAxis(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

function rectOverlapArea(a: ScreenRect, b: ScreenRect, pad = 0): number {
  const ox = Math.min(a.right, b.right + pad) - Math.max(a.left, b.left - pad);
  const oy = Math.min(a.bottom, b.bottom + pad) - Math.max(a.top, b.top - pad);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

/**
 * Pure collision-avoidance solver for positioning the selected-item connection badge
 * (`Connected: N`) relative to camera-projected item coordinates without overlapping
 * active floating item toolbars or clipping outside the viewport.
 */
export function resolveFloatingBadgePosition(
  input: BadgePlacementInput
): { left: number; top: number } {
  const {
    viewportWidth,
    viewportHeight,
    badgeWidth,
    badgeHeight,
    itemTopLeft,
    itemBottomLeft,
    itemBottomRight,
    avoidRects,
    gap = 8,
    marginX = 12,
    marginTop = 12,
    marginBottom = 92,
  } = input;

  const maxLeft = Math.max(marginX, viewportWidth - badgeWidth - marginX);
  const maxTop = Math.max(marginTop, viewportHeight - badgeHeight - marginBottom);

  const rawCandidates: Array<{ x: number; y: number }> = [
    // Preferred: above the item's top-left corner when clear of the toolbar
    { x: itemTopLeft.x, y: itemTopLeft.y - badgeHeight - 4 },
  ];

  if (avoidRects.length > 0) {
    let uLeft = avoidRects[0].left;
    let uTop = avoidRects[0].top;
    let uRight = avoidRects[0].right;
    let uBottom = avoidRects[0].bottom;
    for (let i = 1; i < avoidRects.length; i++) {
      const r = avoidRects[i];
      if (r.left < uLeft) uLeft = r.left;
      if (r.top < uTop) uTop = r.top;
      if (r.right > uRight) uRight = r.right;
      if (r.bottom > uBottom) uBottom = r.bottom;
    }

    const midY = (uTop + uBottom - badgeHeight) / 2;
    rawCandidates.push(
      // Directly above the active floating toolbar (prevents Document toolbar collision)
      { x: itemTopLeft.x, y: uTop - gap - badgeHeight },
      { x: uLeft, y: uTop - gap - badgeHeight },
      // Below the item or below the toolbar if the top edge is tight
      { x: itemBottomLeft.x, y: itemBottomLeft.y + gap },
      { x: uLeft, y: uBottom + gap },
      // Left / right flanks of the toolbar
      { x: uLeft - gap - badgeWidth, y: midY },
      { x: uRight + gap, y: midY }
    );
  } else {
    rawCandidates.push({ x: itemBottomLeft.x, y: itemBottomLeft.y + gap });
  }

  if (itemBottomRight) {
    rawCandidates.push({
      x: itemBottomRight.x - badgeWidth,
      y: itemBottomRight.y + gap,
    });
  }

  let bestPos = {
    left: clampAxis(rawCandidates[0].x, marginX, maxLeft),
    top: clampAxis(rawCandidates[0].y, marginTop, maxTop),
  };
  let bestRawOverlap = Number.POSITIVE_INFINITY;
  let bestPaddedOverlap = Number.POSITIVE_INFINITY;

  for (const cand of rawCandidates) {
    const left = Math.round(clampAxis(cand.x, marginX, maxLeft));
    const top = Math.round(clampAxis(cand.y, marginTop, maxTop));
    const rect: ScreenRect = {
      left,
      top,
      right: left + badgeWidth,
      bottom: top + badgeHeight,
    };

    let paddedOverlap = 0;
    let rawOverlap = 0;
    for (let i = 0; i < avoidRects.length; i++) {
      paddedOverlap += rectOverlapArea(rect, avoidRects[i], gap);
      rawOverlap += rectOverlapArea(rect, avoidRects[i], 0);
    }

    if (paddedOverlap === 0) {
      return { left, top };
    }

    if (
      rawOverlap < bestRawOverlap ||
      (rawOverlap === bestRawOverlap && paddedOverlap < bestPaddedOverlap)
    ) {
      bestRawOverlap = rawOverlap;
      bestPaddedOverlap = paddedOverlap;
      bestPos = { left, top };
    }
  }

  return bestPos;
}
