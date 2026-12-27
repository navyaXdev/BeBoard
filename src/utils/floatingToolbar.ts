import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingMaterialsStore } from '../store/useDrawingMaterialsStore';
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
  const isDrawingMaterialsOpen = useDrawingMaterialsStore((s) => s.isDialogOpen);
  return isDocDialogOpen || isPhotoDeleteOpen || isDrawingMaterialsOpen;
}

/** Minimum spacing in CSS pixels between floating toolbars / badges. */
export const FLOATING_TOOLBAR_GAP_PX = 8;

export type FloatingToolbarItemKind = 'note' | 'photo' | 'document';

export type BadgePlacementSlot =
  | 'above-item-left'
  | 'above-toolbar'
  | 'above-toolbar-left'
  | 'below-item-left'
  | 'below-toolbar'
  | 'left-of-toolbar'
  | 'right-of-toolbar'
  | 'below-item-right';

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface RotatedItemCorners {
  topLeft: ScreenPoint;
  topRight: ScreenPoint;
  bottomLeft: ScreenPoint;
  bottomRight: ScreenPoint;
}

/** Conservative fallback pixel size for frame-0 placement before Drei `<Html>` finishes mounting. */
export const ESTIMATED_TOOLBAR_SIZE: Record<
  FloatingToolbarItemKind,
  { width: number; height: number }
> = {
  note: { width: 310, height: 36 },
  photo: { width: 360, height: 36 },
  document: { width: 440, height: 36 },
};

/**
 * Computes the four world-space corners of a rotated board item (`rotation` in radians around +Z).
 */
export function getRotatedItemCorners(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number
): RotatedItemCorners {
  const hw = width / 2;
  const hh = height / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const toWorld = (lx: number, ly: number): ScreenPoint => ({
    x: x + lx * cos - ly * sin,
    y: y + lx * sin + ly * cos,
  });
  return {
    topLeft: toWorld(-hw, hh),
    topRight: toWorld(hw, hh),
    bottomLeft: toWorld(-hw, -hh),
    bottomRight: toWorld(hw, -hh),
  };
}

/**
 * Mirrors the exact world-space `<Html center>` toolbar anchor used by
 * `StickyNote`, `PinnedPhoto`, and `PinnedDocument` (including item rotation).
 */
export function getItemToolbarWorldAnchor(
  kind: FloatingToolbarItemKind,
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: number
): { x: number; y: number; localZ: number } {
  const localX = kind === 'document' ? width / 2 - 0.08 : width / 2 - 0.06;
  const localY = kind === 'document' ? height / 2 + 0.24 : height / 2 + 0.18;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return {
    x: x + localX * cos - localY * sin,
    y: y + localX * sin + localY * cos,
    localZ: 0.08,
  };
}

/** Builds a screen-space AABB spanning the provided projected points. */
export function computeScreenRectFromPoints(
  points: ReadonlyArray<ScreenPoint>
): ScreenRect | null {
  if (points.length === 0) return null;
  let left = points[0].x;
  let right = points[0].x;
  let top = points[0].y;
  let bottom = points[0].y;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.x < left) left = p.x;
    if (p.x > right) right = p.x;
    if (p.y < top) top = p.y;
    if (p.y > bottom) bottom = p.y;
  }
  return { left, top, right, bottom };
}

export interface BadgePlacementInput {
  viewportWidth: number;
  viewportHeight: number;
  badgeWidth: number;
  badgeHeight: number;
  itemTopLeft: ScreenPoint;
  itemBottomLeft: ScreenPoint;
  itemBottomRight?: ScreenPoint;
  /** Projected bounding box of the selected item so exterior slots avoid covering its face. */
  itemBoundsRect?: ScreenRect | null;
  avoidRects: ReadonlyArray<ScreenRect>;
  /** Previously chosen placement slot for anti-flicker hysteresis during smooth pan/zoom. */
  previousSlot?: BadgePlacementSlot | null;
  /** Extra margin before switching away from `previousSlot` once already cleanly placed. */
  hysteresisPx?: number;
  gap?: number;
  marginX?: number;
  marginTop?: number;
  marginBottom?: number;
}

export interface BadgePlacementResult {
  left: number;
  top: number;
  slot: BadgePlacementSlot;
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
 * active floating item toolbars, covering the item face, or clipping outside the viewport.
 */
export function resolveFloatingBadgePosition(
  input: BadgePlacementInput
): BadgePlacementResult {
  const {
    viewportWidth,
    viewportHeight,
    badgeWidth,
    badgeHeight,
    itemTopLeft,
    itemBottomLeft,
    itemBottomRight,
    itemBoundsRect = null,
    avoidRects,
    previousSlot = null,
    hysteresisPx = 4,
    gap = FLOATING_TOOLBAR_GAP_PX,
    marginX = 12,
    marginTop = 12,
    marginBottom = 92,
  } = input;

  const maxLeft = Math.max(marginX, viewportWidth - badgeWidth - marginX);
  const maxTop = Math.max(marginTop, viewportHeight - badgeHeight - marginBottom);

  const candidates: Array<{ slot: BadgePlacementSlot; x: number; y: number }> = [
    // Preferred: above the item's top-left corner when clear of the toolbar
    {
      slot: 'above-item-left',
      x: itemTopLeft.x,
      y: itemTopLeft.y - badgeHeight - gap,
    },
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
    candidates.push(
      // Directly above the active floating toolbar (prevents Document toolbar collision)
      {
        slot: 'above-toolbar',
        x: itemTopLeft.x,
        y: uTop - gap - badgeHeight,
      },
      {
        slot: 'above-toolbar-left',
        x: uLeft,
        y: uTop - gap - badgeHeight,
      },
      // Below the item or below the toolbar if the top edge is tight
      {
        slot: 'below-item-left',
        x: itemBottomLeft.x,
        y: itemBottomLeft.y + gap,
      },
      {
        slot: 'below-toolbar',
        x: uLeft,
        y: uBottom + gap,
      },
      // Left / right flanks of the toolbar
      {
        slot: 'left-of-toolbar',
        x: uLeft - gap - badgeWidth,
        y: midY,
      },
      {
        slot: 'right-of-toolbar',
        x: uRight + gap,
        y: midY,
      }
    );
  } else {
    candidates.push({
      slot: 'below-item-left',
      x: itemBottomLeft.x,
      y: itemBottomLeft.y + gap,
    });
  }

  if (itemBottomRight) {
    candidates.push({
      slot: 'below-item-right',
      x: itemBottomRight.x - badgeWidth,
      y: itemBottomRight.y + gap,
    });
  }

  const evaluated = candidates.map((cand) => {
    const left = Math.round(clampAxis(cand.x, marginX, maxLeft));
    const top = Math.round(clampAxis(cand.y, marginTop, maxTop));
    const rect: ScreenRect = {
      left,
      top,
      right: left + badgeWidth,
      bottom: top + badgeHeight,
    };

    let rawOverlap = 0;
    let paddedOverlap = 0;
    let hysteresisOverlap = 0;
    const stickyPad = Math.max(0, gap - hysteresisPx);

    for (let i = 0; i < avoidRects.length; i++) {
      rawOverlap += rectOverlapArea(rect, avoidRects[i], 0);
      paddedOverlap += rectOverlapArea(rect, avoidRects[i], gap);
      hysteresisOverlap += rectOverlapArea(rect, avoidRects[i], stickyPad);
    }

    const itemOverlap = itemBoundsRect
      ? rectOverlapArea(rect, itemBoundsRect, 2)
      : 0;

    return {
      slot: cand.slot,
      left,
      top,
      rawOverlap,
      paddedOverlap,
      hysteresisOverlap,
      itemOverlap,
    };
  });

  // Anti-flicker stickiness: stay on the previous slot while it remains cleanly clear
  if (previousSlot) {
    const prev = evaluated.find((c) => c.slot === previousSlot);
    if (prev && prev.hysteresisOverlap === 0 && prev.itemOverlap === 0) {
      return { left: prev.left, top: prev.top, slot: prev.slot };
    }
  }

  // First pass: zero toolbar overlap (with full gap) AND zero item-face overlap
  const ideal = evaluated.find((c) => c.paddedOverlap === 0 && c.itemOverlap === 0);
  if (ideal) {
    return { left: ideal.left, top: ideal.top, slot: ideal.slot };
  }

  // Second pass: zero toolbar overlap (with full gap), preferring smallest item-face overlap
  const clearOfToolbars = evaluated.filter((c) => c.paddedOverlap === 0);
  if (clearOfToolbars.length > 0) {
    let best = clearOfToolbars[0];
    for (let i = 1; i < clearOfToolbars.length; i++) {
      if (clearOfToolbars[i].itemOverlap < best.itemOverlap) {
        best = clearOfToolbars[i];
      }
    }
    return { left: best.left, top: best.top, slot: best.slot };
  }

  // Fallback (extreme small viewport): minimize raw toolbar overlap, then padded, then item overlap
  let best = evaluated[0];
  for (let i = 1; i < evaluated.length; i++) {
    const cur = evaluated[i];
    if (
      cur.rawOverlap < best.rawOverlap ||
      (cur.rawOverlap === best.rawOverlap && cur.paddedOverlap < best.paddedOverlap) ||
      (cur.rawOverlap === best.rawOverlap &&
        cur.paddedOverlap === best.paddedOverlap &&
        cur.itemOverlap < best.itemOverlap)
    ) {
      best = cur;
    }
  }

  return { left: best.left, top: best.top, slot: best.slot };
}
