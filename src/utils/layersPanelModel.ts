import type { BoardArrow } from '../types/arrow';
import type { DocumentFile, PinnedDocument } from '../types/document';
import type { DrawingStroke } from '../types/drawing';
import { NOTE_PALETTE, type StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
import {
  type BoardShape,
  type CustomShapeAsset,
  getShapeDefinition,
} from '../types/shape';
import type { BoardTextBox } from '../types/textBox';
import {
  type LayerItemKind,
  buildOrderedLayerList,
} from './layerOrder';
import type { ZOrderedItem } from './zOrder';

export const LAYER_PANEL_ROW_HEIGHT = 42;
export const LAYER_PANEL_WINDOW_THRESHOLD = 150;
export const LAYER_PANEL_OVERSCAN = 8;

export interface LayersPanelRow {
  kind: LayerItemKind;
  id: string;
  zIndex: number;
  createdAt: number;
  /** Bottom-to-top rank (0 = backmost, total-1 = frontmost) */
  rank: number;
  /** Top-to-bottom display index in Layers Panel (0 = frontmost) */
  uiIndex: number;
  label: string;
  subtitle: string;
  accentColor: string | null;
}

export interface LayersPanelInputs {
  notes: ReadonlyArray<StickyNote>;
  photos: ReadonlyArray<PinnedPhoto>;
  docs: ReadonlyArray<PinnedDocument>;
  docFiles: ReadonlyArray<DocumentFile>;
  textBoxes: ReadonlyArray<BoardTextBox>;
  shapes?: ReadonlyArray<BoardShape>;
  customShapes?: ReadonlyArray<CustomShapeAsset>;
  arrows?: ReadonlyArray<BoardArrow>;
  annotations?: ReadonlyArray<ZOrderedItem | DrawingStroke>;
}

function truncateTextSnippet(raw: string, maxChars = 26): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return '';
  if (firstLine.length <= maxChars) return firstLine;
  return `${firstLine.slice(0, maxChars - 1)}…`;
}

/**
 * Builds Layers Panel rows sorted Front-to-Back (frontmost layer first at uiIndex 0).
 */
export function buildLayersPanelRows(
  inputs: LayersPanelInputs
): LayersPanelRow[] {
  const ordered = buildOrderedLayerList({
    notes: inputs.notes,
    photos: inputs.photos,
    docs: inputs.docs,
    textBoxes: inputs.textBoxes,
    shapes: inputs.shapes,
    arrows: inputs.arrows,
    annotations: inputs.annotations,
  });

  if (ordered.length === 0) return [];

  const noteById = new Map(inputs.notes.map((n) => [n.id, n]));
  const photoById = new Map(inputs.photos.map((p) => [p.id, p]));
  const docById = new Map(inputs.docs.map((d) => [d.id, d]));
  const fileTitleById = new Map(inputs.docFiles.map((f) => [f.id, f.title]));
  const tbById = new Map(inputs.textBoxes.map((b) => [b.id, b]));
  const shapeById = new Map((inputs.shapes ?? []).map((sh) => [sh.id, sh]));
  const customShapeById = new Map((inputs.customShapes ?? []).map((c) => [c.id, c]));
  const arrowById = new Map((inputs.arrows ?? []).map((ar) => [ar.id, ar]));
  const annById = new Map((inputs.annotations ?? []).map((an) => [an.id, an]));

  let noteCounter = 0;
  let photoCounter = 0;
  let docCounter = 0;
  let tbCounter = 0;
  let shapeCounter = 0;
  let arrowCounter = 0;
  let annCounter = 0;

  // Assign stable kind numbers in creation/stack order so unnamed items remain distinguishable
  const labelByKey = new Map<
    string,
    { label: string; subtitle: string; accentColor: string | null }
  >();
  for (const entry of ordered) {
    const key = `${entry.kind}:${entry.id}`;
    if (entry.kind === 'note') {
      noteCounter++;
      const note = noteById.get(entry.id);
      const snippet = note ? truncateTextSnippet(note.text) : '';
      const swatch = note ? NOTE_PALETTE[note.color]?.paper ?? '#EFE29C' : '#EFE29C';
      labelByKey.set(key, {
        label: snippet || `Sticky note ${noteCounter}`,
        subtitle: 'Note',
        accentColor: swatch,
      });
    } else if (entry.kind === 'photo') {
      photoCounter++;
      const photo = photoById.get(entry.id);
      const caption = photo ? truncateTextSnippet(photo.caption) : '';
      labelByKey.set(key, {
        label: caption || `Photo ${photoCounter}`,
        subtitle: 'Photo',
        accentColor: '#C9A46A',
      });
    } else if (entry.kind === 'document') {
      docCounter++;
      const stack = docById.get(entry.id);
      const title = stack ? fileTitleById.get(stack.documentId) : undefined;
      const pagesLabel = stack
        ? `${stack.pages.length} ${stack.pages.length === 1 ? 'pg' : 'pgs'}`
        : '';
      labelByKey.set(key, {
        label: truncateTextSnippet(title ?? '', 24) || `Document ${docCounter}`,
        subtitle: pagesLabel ? `PDF · ${pagesLabel}` : 'PDF',
        accentColor: '#D8C49A',
      });
    } else if (entry.kind === 'textbox') {
      tbCounter++;
      const box = tbById.get(entry.id);
      const snippet = box ? truncateTextSnippet(box.text) : '';
      labelByKey.set(key, {
        label: snippet || `Text box ${tbCounter}`,
        subtitle: 'Text',
        accentColor: box?.color ?? '#F2F0E6',
      });
    } else if (entry.kind === 'shape') {
      shapeCounter++;
      const sh = shapeById.get(entry.id);
      const customAsset =
        sh?.shapeType === 'custom' && sh.customShapeId
          ? customShapeById.get(sh.customShapeId)
          : undefined;
      const baseName =
        sh?.label?.trim() ||
        (sh?.shapeType === 'custom'
          ? customAsset?.name || `Custom SVG ${shapeCounter}`
          : getShapeDefinition(sh?.builtInKind).label);
      const lockedSuffix = sh?.locked ? ' · Locked' : '';
      labelByKey.set(key, {
        label: truncateTextSnippet(baseName, 26) || `Shape ${shapeCounter}`,
        subtitle: `Shape${lockedSuffix}`,
        accentColor: sh?.fillColor ?? sh?.strokeColor ?? '#C9A46A',
      });
    } else if (entry.kind === 'arrow') {
      arrowCounter++;
      const ar = arrowById.get(entry.id);
      const isBranch = Boolean(ar?.attachment);
      const modeName =
        ar?.mode === 'double'
          ? 'Double Arrow'
          : ar?.mode === 'curved'
            ? 'Curved Arrow'
            : ar?.mode === 'multi-point'
              ? 'Multi-Point Arrow'
              : ar?.mode === 'elbow'
                ? 'Elbow Arrow'
                : ar?.mode === 'freeform'
                  ? 'Freeform Arrow'
                  : ar?.mode === 'branch' || isBranch
                    ? 'Branch Arrow'
                    : 'Straight Arrow';
      const lockedSuffix = ar?.locked ? ' · Locked' : '';
      labelByKey.set(key, {
        label: ar?.label?.trim() || `${modeName} ${arrowCounter}`,
        subtitle: `${isBranch ? 'Branch' : 'Arrow'}${lockedSuffix}`,
        accentColor: ar?.color ?? '#EADBB8',
      });
    } else {
      annCounter++;
      const ann = annById.get(entry.id) as DrawingStroke | undefined;
      const strokeLabel =
        ann && 'tool' in ann
          ? `${ann.tool === 'sketch' ? 'Sketch' : 'Pen'} Stroke ${annCounter}`
          : `Annotation ${annCounter}`;
      labelByKey.set(key, {
        label: strokeLabel,
        subtitle: 'Drawing',
        accentColor: ann && 'color' in ann ? ann.color : '#C9A46A',
      });
    }
  }

  // Front-to-Back order: reverse bottom-up list so frontmost is row 0
  const total = ordered.length;
  const rows: LayersPanelRow[] = new Array(total);
  for (let i = 0; i < total; i++) {
    const rank = total - 1 - i;
    const entry = ordered[rank];
    const meta = labelByKey.get(`${entry.kind}:${entry.id}`)!;
    rows[i] = {
      kind: entry.kind,
      id: entry.id,
      zIndex: entry.zIndex,
      createdAt: entry.createdAt,
      rank,
      uiIndex: i,
      label: meta.label,
      subtitle: meta.subtitle,
      accentColor: meta.accentColor,
    };
  }
  return rows;
}

export interface LayerListWindow {
  windowed: boolean;
  startIndex: number;
  endIndex: number;
  offsetTopPx: number;
  totalHeightPx: number;
}

/**
 * Computes rendered slice bounds for large layer lists (> 150 items) to keep scroll O(visible).
 */
export function computeLayerListWindow(
  totalCount: number,
  scrollTopPx: number,
  viewportHeightPx: number,
  rowHeight = LAYER_PANEL_ROW_HEIGHT,
  overscan = LAYER_PANEL_OVERSCAN
): LayerListWindow {
  const safeCount = Math.max(0, Math.floor(totalCount));
  const totalHeightPx = safeCount * rowHeight;

  if (safeCount <= LAYER_PANEL_WINDOW_THRESHOLD) {
    return {
      windowed: false,
      startIndex: 0,
      endIndex: safeCount,
      offsetTopPx: 0,
      totalHeightPx,
    };
  }

  const safeScroll = Math.max(0, scrollTopPx);
  const safeViewport = Math.max(rowHeight, viewportHeightPx);
  const visibleStart = Math.floor(safeScroll / rowHeight);
  const visibleEnd = Math.ceil((safeScroll + safeViewport) / rowHeight);

  const startIndex = Math.max(0, visibleStart - overscan);
  const endIndex = Math.min(safeCount, visibleEnd + overscan);

  return {
    windowed: true,
    startIndex,
    endIndex,
    offsetTopPx: startIndex * rowHeight,
    totalHeightPx,
  };
}

/**
 * Converts a Front-to-Back Layers Panel drop (`dropGapUiIdx` in `0..totalCount`)
 * into a canonical bottom-up `moveToIndex` operation for `computeLayerOrderMutation`.
 * Returns `null` if dropping at the item's existing slot (no-op).
 */
export function computePanelDropMoveOp(
  totalCount: number,
  fromUiIdx: number,
  dropGapUiIdx: number
): { type: 'moveToIndex'; targetIndex: number; destUiIdx: number } | null {
  if (totalCount <= 1) return null;
  if (fromUiIdx < 0 || fromUiIdx >= totalCount) return null;
  const clampedGap = Math.max(0, Math.min(totalCount, Math.round(dropGapUiIdx)));
  if (clampedGap === fromUiIdx || clampedGap === fromUiIdx + 1) {
    return null;
  }
  const destUiIdx = clampedGap > fromUiIdx ? clampedGap - 1 : clampedGap;
  const clampedDest = Math.max(0, Math.min(totalCount - 1, destUiIdx));
  const targetIndex = totalCount - 1 - clampedDest;
  return {
    type: 'moveToIndex',
    targetIndex,
    destUiIdx: clampedDest,
  };
}
