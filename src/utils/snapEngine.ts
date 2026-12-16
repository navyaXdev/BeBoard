import { useDocumentsStore } from '../store/useDocumentsStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import {
  type ArrowAnnotation,
  type ArrowBinding,
  type ArrowTargetKind,
  type AttachmentAnchorKind,
  BOARD_GRID_SNAP_STEP,
  type BoardAnnotation,
  MIN_ARROW_LENGTH,
  type ShapeAnnotation,
  type TextAnnotation,
} from '../types/drawing';
import { getNoteDimensions } from '../types/note';
import { getPhotoDimensions } from '../types/photo';
import { getDocumentStackDimensions } from './documentBounds';

export type AttachableAnnotation = ShapeAnnotation | TextAnnotation;

export interface BoardAttachableTarget {
  targetKind: ArrowTargetKind;
  targetId: string;
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotation: number;
  shapeKind?: ShapeAnnotation['shape'];
}

export interface TargetAnchorPoint {
  anchor: AttachmentAnchorKind;
  localX: number;
  localY: number;
  x: number;
  y: number;
}

export interface MagneticSnapResult {
  x: number;
  y: number;
  targetKind: ArrowTargetKind;
  targetId: string;
  anchor: AttachmentAnchorKind;
  binding: ArrowBinding;
}

export interface AlignmentGuide {
  axis: 'x' | 'y';
  coord: number;
  minSpan: number;
  maxSpan: number;
}

export interface AxisBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function isAttachableTarget(ann: BoardAnnotation): ann is AttachableAnnotation {
  return (
    ann.kind === 'textbox' ||
    (ann.kind === 'shape' && ann.shape !== 'line')
  );
}

export function annotationToAttachableTarget(
  target: AttachableAnnotation
): BoardAttachableTarget {
  if (target.kind === 'textbox') {
    return {
      targetKind: 'annotation',
      targetId: target.id,
      cx: target.x,
      cy: target.y,
      width: target.width,
      height: target.height,
      rotation: target.rotation ?? 0,
    };
  }
  return {
    targetKind: 'annotation',
    targetId: target.id,
    cx: (target.x1 + target.x2) / 2,
    cy: (target.y1 + target.y2) / 2,
    width: Math.max(0.04, Math.abs(target.x2 - target.x1)),
    height: Math.max(0.04, Math.abs(target.y2 - target.y1)),
    rotation: target.rotation ?? 0,
    shapeKind: target.shape,
  };
}

function isBoardTargetDescriptor(
  t: AttachableAnnotation | BoardAttachableTarget
): t is BoardAttachableTarget {
  return 'targetKind' in t && 'targetId' in t;
}

export function getTargetCenterAndSize(
  target: AttachableAnnotation | BoardAttachableTarget
): {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotation: number;
  shapeKind?: ShapeAnnotation['shape'];
} {
  if (isBoardTargetDescriptor(target)) {
    return {
      cx: target.cx,
      cy: target.cy,
      width: Math.max(0.04, target.width),
      height: Math.max(0.04, target.height),
      rotation: target.rotation ?? 0,
      shapeKind: target.shapeKind,
    };
  }
  const d = annotationToAttachableTarget(target);
  return {
    cx: d.cx,
    cy: d.cy,
    width: d.width,
    height: d.height,
    rotation: d.rotation,
    shapeKind: d.shapeKind,
  };
}

/**
 * Collects live attachable descriptors for all Sticky Notes, Pinned Photos, and Pinned PDF Documents
 * without altering their stores or data schemas.
 */
export function collectBoardItemTargets(): BoardAttachableTarget[] {
  const out: BoardAttachableTarget[] = [];

  try {
    const notes = useNotesStore.getState().notes;
    for (const n of notes) {
      const dims = getNoteDimensions(n.noteSize);
      out.push({
        targetKind: 'note',
        targetId: n.id,
        cx: n.x,
        cy: n.y,
        width: dims.width,
        height: dims.height,
        rotation: n.rotation ?? 0,
      });
    }
  } catch {
    // Store unavailable in isolated tests
  }

  try {
    const photos = usePhotosStore.getState().photos;
    for (const p of photos) {
      const dims = getPhotoDimensions(p.width, p.aspect);
      out.push({
        targetKind: 'photo',
        targetId: p.id,
        cx: p.x,
        cy: p.y,
        width: dims.width,
        height: dims.height,
        rotation: p.rotation ?? 0,
      });
    }
  } catch {
    // Store unavailable in isolated tests
  }

  try {
    const docs = useDocumentsStore.getState().pinnedDocs;
    for (const d of docs) {
      const dims = getDocumentStackDimensions(d.width, d.firstPageAspect);
      out.push({
        targetKind: 'document',
        targetId: d.id,
        cx: d.x,
        cy: d.y,
        width: dims.width,
        height: dims.height,
        rotation: d.rotation ?? 0,
      });
    }
  } catch {
    // Store unavailable in isolated tests
  }

  return out;
}

export function rotatePointAround(
  x: number,
  y: number,
  cx: number,
  cy: number,
  angle: number
): { x: number; y: number } {
  if (!angle) return { x, y };
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = x - cx;
  const dy = y - cy;
  return {
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  };
}

export function localNormalizedToWorld(
  target: AttachableAnnotation | BoardAttachableTarget,
  localX: number,
  localY: number
): { x: number; y: number } {
  const { cx, cy, width, height, rotation } = getTargetCenterAndSize(target);
  const wx = cx + localX * width;
  const wy = cy + localY * height;
  return rotatePointAround(wx, wy, cx, cy, rotation);
}

const ANCHOR_DEFS: ReadonlyArray<{
  anchor: AttachmentAnchorKind;
  lx: number;
  ly: number;
}> = [
  { anchor: 'n', lx: 0, ly: 0.5 },
  { anchor: 'ne', lx: 0.5, ly: 0.5 },
  { anchor: 'e', lx: 0.5, ly: 0 },
  { anchor: 'se', lx: 0.5, ly: -0.5 },
  { anchor: 's', lx: 0, ly: -0.5 },
  { anchor: 'sw', lx: -0.5, ly: -0.5 },
  { anchor: 'w', lx: -0.5, ly: 0 },
  { anchor: 'nw', lx: -0.5, ly: 0.5 },
  { anchor: 'center', lx: 0, ly: 0 },
];

/**
 * Returns shape-accurate attachment anchor coordinates in world space for compatible shapes,
 * text boxes, sticky notes, pinned photos, and pinned PDF documents.
 */
export function getTargetAnchorsWorld(
  target: AttachableAnnotation | BoardAttachableTarget
): TargetAnchorPoint[] {
  const { cx, cy, width, height, rotation, shapeKind } = getTargetCenterAndSize(target);
  const anchors: TargetAnchorPoint[] = [];

  for (const def of ANCHOR_DEFS) {
    let lx = def.lx;
    let ly = def.ly;

    if (shapeKind === 'circle' || shapeKind === 'ellipse') {
      if (
        def.anchor === 'ne' ||
        def.anchor === 'se' ||
        def.anchor === 'sw' ||
        def.anchor === 'nw'
      ) {
        lx *= Math.SQRT1_2;
        ly *= Math.SQRT1_2;
      }
      if (shapeKind === 'circle') {
        const minSide = Math.min(width, height);
        lx *= minSide / width;
        ly *= minSide / height;
      }
    } else if (shapeKind === 'diamond') {
      if (
        def.anchor === 'ne' ||
        def.anchor === 'se' ||
        def.anchor === 'sw' ||
        def.anchor === 'nw'
      ) {
        lx *= 0.5;
        ly *= 0.5;
      }
    } else if (shapeKind === 'triangle') {
      if (def.anchor === 'ne' || def.anchor === 'e') {
        lx = 0.25;
        ly = 0;
      } else if (def.anchor === 'nw' || def.anchor === 'w') {
        lx = -0.25;
        ly = 0;
      }
    }

    const wx = cx + lx * width;
    const wy = cy + ly * height;
    const rotated = rotatePointAround(wx, wy, cx, cy, rotation);
    anchors.push({
      anchor: def.anchor,
      localX: lx,
      localY: ly,
      x: rotated.x,
      y: rotated.y,
    });
  }

  return anchors;
}

function getUnifiedTargets(
  annotations: ReadonlyArray<BoardAnnotation>,
  extraBoardTargets?: ReadonlyArray<BoardAttachableTarget>
): BoardAttachableTarget[] {
  const list: BoardAttachableTarget[] = [];
  for (const ann of annotations) {
    if (isAttachableTarget(ann)) {
      list.push(annotationToAttachableTarget(ann));
    }
  }
  const boardItems = extraBoardTargets ?? collectBoardItemTargets();
  for (const item of boardItems) {
    list.push(item);
  }
  return list;
}

/**
 * Finds the best magnetic attachment point across shapes, text annotations,
 * sticky notes, pinned photos, and pinned PDF documents.
 */
export function findMagneticAttachment(
  worldX: number,
  worldY: number,
  annotations: ReadonlyArray<BoardAnnotation>,
  snapRadius = 0.36,
  excludeIds?: ReadonlySet<string>,
  extraBoardTargets?: ReadonlyArray<BoardAttachableTarget>
): MagneticSnapResult | null {
  const targets = getUnifiedTargets(annotations, extraBoardTargets);
  let best: MagneticSnapResult | null = null;
  let bestDistSq = snapRadius * snapRadius;

  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (t.targetKind === 'annotation' && excludeIds?.has(t.targetId)) continue;

    const anchors = getTargetAnchorsWorld(t);
    for (const pt of anchors) {
      const bias = pt.anchor === 'center' ? 1.15 : 1.0;
      const dx = worldX - pt.x;
      const dy = worldY - pt.y;
      const dSq = (dx * dx + dy * dy) * bias;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        best = {
          x: pt.x,
          y: pt.y,
          targetKind: t.targetKind,
          targetId: t.targetId,
          anchor: pt.anchor,
          binding: {
            targetKind: t.targetKind,
            targetId: t.targetId,
            localX: pt.localX,
            localY: pt.localY,
            anchor: pt.anchor,
          },
        };
      }
    }
  }

  return best;
}

/**
 * Finds the nearest compatible target (annotation or board item) for displaying attachment dots on hover.
 */
export function findHoverAttachableTarget(
  worldX: number,
  worldY: number,
  annotations: ReadonlyArray<BoardAnnotation>,
  padding = 0.45,
  excludeIds?: ReadonlySet<string>,
  extraBoardTargets?: ReadonlyArray<BoardAttachableTarget>
): BoardAttachableTarget | null {
  const targets = getUnifiedTargets(annotations, extraBoardTargets);
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (t.targetKind === 'annotation' && excludeIds?.has(t.targetId)) continue;

    const unrot = rotatePointAround(worldX, worldY, t.cx, t.cy, -t.rotation);
    if (
      Math.abs(unrot.x - t.cx) <= t.width / 2 + padding &&
      Math.abs(unrot.y - t.cy) <= t.height / 2 + padding
    ) {
      return t;
    }
  }
  return null;
}

function makeTargetLookupKey(kind: ArrowTargetKind | undefined, id: string): string {
  return `${kind ?? 'annotation'}:${id}`;
}

/**
 * Synchronizes connected arrow endpoints against both annotations AND board items (notes/photos/PDFs),
 * cleaning up any broken references cleanly while preserving the arrow's last world position.
 */
export function syncBoundArrows(
  annotations: BoardAnnotation[],
  extraBoardTargets?: ReadonlyArray<BoardAttachableTarget>
): {
  annotations: BoardAnnotation[];
  changed: boolean;
} {
  const targets = getUnifiedTargets(annotations, extraBoardTargets);
  const targetsByKey = new Map<string, BoardAttachableTarget>();
  for (const t of targets) {
    targetsByKey.set(makeTargetLookupKey(t.targetKind, t.targetId), t);
  }

  let anyChanged = false;
  const next = annotations.map((ann) => {
    if (ann.kind !== 'arrow') return ann;

    let x1 = ann.x1;
    let y1 = ann.y1;
    let x2 = ann.x2;
    let y2 = ann.y2;
    let startBinding = ann.startBinding ?? null;
    let endBinding = ann.endBinding ?? null;
    let arrowChanged = false;

    if (startBinding) {
      const target = targetsByKey.get(
        makeTargetLookupKey(startBinding.targetKind, startBinding.targetId)
      );
      if (!target) {
        startBinding = null;
        arrowChanged = true;
      } else {
        const pt = localNormalizedToWorld(
          target,
          startBinding.localX,
          startBinding.localY
        );
        if (Math.abs(pt.x - x1) > 1e-5 || Math.abs(pt.y - y1) > 1e-5) {
          x1 = pt.x;
          y1 = pt.y;
          arrowChanged = true;
        }
      }
    }

    if (endBinding) {
      const target = targetsByKey.get(
        makeTargetLookupKey(endBinding.targetKind, endBinding.targetId)
      );
      if (!target) {
        endBinding = null;
        arrowChanged = true;
      } else {
        const pt = localNormalizedToWorld(
          target,
          endBinding.localX,
          endBinding.localY
        );
        if (Math.abs(pt.x - x2) > 1e-5 || Math.abs(pt.y - y2) > 1e-5) {
          x2 = pt.x;
          y2 = pt.y;
          arrowChanged = true;
        }
      }
    }

    if (Math.hypot(x2 - x1, y2 - y1) < MIN_ARROW_LENGTH * 0.25 && arrowChanged) {
      x2 = x1 + MIN_ARROW_LENGTH * 0.5;
    }

    if (!arrowChanged) return ann;
    anyChanged = true;
    const updated: ArrowAnnotation = {
      ...ann,
      x1,
      y1,
      x2,
      y2,
      startBinding,
      endBinding,
    };
    return updated;
  });

  return anyChanged ? { annotations: next, changed: true } : { annotations, changed: false };
}

/**
 * Computes non-intrusive alignment snapping + guide lines and optional 0.25u grid snapping during drag.
 */
export function computeDragSnap(params: {
  movingBox: AxisBox;
  staticBoxes: ReadonlyArray<AxisBox>;
  snapThreshold?: number;
  gridSnapEnabled: boolean;
  gridStep?: number;
  disabled?: boolean;
}): { dx: number; dy: number; guides: AlignmentGuide[] } {
  if (params.disabled) {
    return { dx: 0, dy: 0, guides: [] };
  }

  const threshold = params.snapThreshold ?? 0.14;
  const gridStep = params.gridStep ?? BOARD_GRID_SNAP_STEP;
  const mb = params.movingBox;
  const mCx = (mb.minX + mb.maxX) / 2;
  const mCy = (mb.minY + mb.maxY) / 2;

  let bestDx = 0;
  let bestAbsDx = threshold;
  let snappedXCoord: number | null = null;
  let snappedXSpan: [number, number] | null = null;

  let bestDy = 0;
  let bestAbsDy = threshold;
  let snappedYCoord: number | null = null;
  let snappedYSpan: [number, number] | null = null;

  const xSources = [mb.minX, mCx, mb.maxX];
  const ySources = [mb.minY, mCy, mb.maxY];

  for (const sb of params.staticBoxes) {
    const sCx = (sb.minX + sb.maxX) / 2;
    const sCy = (sb.minY + sb.maxY) / 2;
    const xTargets = [sb.minX, sCx, sb.maxX];
    const yTargets = [sb.minY, sCy, sb.maxY];

    for (const sx of xSources) {
      for (const tx of xTargets) {
        const diff = tx - sx;
        if (Math.abs(diff) < bestAbsDx) {
          bestAbsDx = Math.abs(diff);
          bestDx = diff;
          snappedXCoord = tx;
          snappedXSpan = [Math.min(mb.minY, sb.minY), Math.max(mb.maxY, sb.maxY)];
        }
      }
    }

    for (const sy of ySources) {
      for (const ty of yTargets) {
        const diff = ty - sy;
        if (Math.abs(diff) < bestAbsDy) {
          bestAbsDy = Math.abs(diff);
          bestDy = diff;
          snappedYCoord = ty;
          snappedYSpan = [Math.min(mb.minX, sb.minX), Math.max(mb.maxX, sb.maxX)];
        }
      }
    }
  }

  if (params.gridSnapEnabled) {
    if (snappedXCoord === null) {
      const snappedMinX = Math.round(mb.minX / gridStep) * gridStep;
      bestDx = snappedMinX - mb.minX;
    }
    if (snappedYCoord === null) {
      const snappedMinY = Math.round(mb.minY / gridStep) * gridStep;
      bestDy = snappedMinY - mb.minY;
    }
  }

  const guides: AlignmentGuide[] = [];
  if (snappedXCoord !== null && snappedXSpan) {
    guides.push({
      axis: 'x',
      coord: snappedXCoord,
      minSpan: snappedXSpan[0] - 0.3,
      maxSpan: snappedXSpan[1] + 0.3,
    });
  }
  if (snappedYCoord !== null && snappedYSpan) {
    guides.push({
      axis: 'y',
      coord: snappedYCoord,
      minSpan: snappedYSpan[0] - 0.3,
      maxSpan: snappedYSpan[1] + 0.3,
    });
  }

  return { dx: bestDx, dy: bestDy, guides };
}
