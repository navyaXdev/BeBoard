import {
  NOTE_SIZE_DIMENSIONS,
  type ColorRun,
  type NoteAlign,
  type NoteBlock,
  type NoteBlockType,
  type NoteFontFamily,
  type NoteSize,
  type NoteTextSize,
  getNoteDimensions,
} from '../types/note';
import {
  computeNumberLabels,
  getChecklistProgress,
  getLineRanges,
  normalizeBlocks,
  type ChecklistProgress,
} from './noteBlocks';
import { DEFAULT_TEXT_COLOR, sanitizeNoteTextColor } from './noteColors';
import { buildColoredSegments, normalizeRuns, type ColoredSegment } from './noteRuns';

export const NOTE_CANVAS_SIZE = 1024;
export const NOTE_LOW_RES_CANVAS_SIZE = 384;

// Base pixel sizes defined on a 512px reference coordinate system, scaled by canvasSize / 512
const BASE_FIXED_FONT_PX: Record<Exclude<NoteTextSize, 'auto'>, number> = {
  s: 32,
  m: 44,
  l: 58,
  xl: 74,
};

const MIN_BASE_FONT_PX = 16;

export type WidthMeasurer = (text: string, fontPx: number) => number;

function defaultApproximateWidth(text: string, fontPx: number): number {
  return text.length * fontPx * 0.48;
}

export interface LineColorSegment {
  text: string;
  color: string;
}

export interface WrappedLineRange {
  start: number;
  end: number;
  text: string;
  segments: LineColorSegment[];
  lineIndex: number;
  blockType: NoteBlockType;
  checked: boolean;
  numberLabel: number | null;
  indentPx: number;
  markerColor: string;
  isFirstWrappedLine: boolean;
}

export interface NoteCheckboxHitZone {
  lineIndex: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export interface NoteTextLayoutResult {
  fontSizePx: number;
  targetSizePx: number;
  canvasSize: number;
  lines: WrappedLineRange[];
  reduced: boolean;
  padX: number;
  topY: number;
  bottomPad: number;
  maxWidth: number;
  progress: ChecklistProgress;
  checkboxHitZones: NoteCheckboxHitZone[];
}

interface RawLineSpan {
  start: number;
  end: number;
  text: string;
  lineIndex: number;
  blockType: NoteBlockType;
  checked: boolean;
  numberLabel: number | null;
  indentPx: number;
  isFirstWrappedLine: boolean;
}

interface WrapResult {
  spans: RawLineSpan[];
  forcedSplitTokens: Set<string>;
}

function getLineIndentPx(
  blockType: NoteBlockType,
  numberLabel: number | null,
  fontPx: number,
  measureWidth: WidthMeasurer
): number {
  if (blockType === 'text') return 0;
  if (blockType === 'bullet') return Math.round(fontPx * 0.85);
  if (blockType === 'check') return Math.round(fontPx * 1.1);
  const label = `${numberLabel ?? 1}.`;
  return Math.max(
    Math.round(fontPx * 1.05),
    Math.ceil(measureWidth(label, fontPx)) + Math.round(fontPx * 0.28)
  );
}

function wrapTextToLineSpans(
  text: string,
  blocks: ReadonlyArray<NoteBlock>,
  numberLabels: ReadonlyArray<number | null>,
  maxWidth: number,
  fontPx: number,
  measureWidth: WidthMeasurer
): WrapResult {
  const spans: RawLineSpan[] = [];
  const forcedSplitTokens = new Set<string>();
  const rawLines = text.split('\n');
  let paraStart = 0;

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    const para = rawLines[lineIdx];
    const block = blocks[lineIdx] ?? { type: 'text' as NoteBlockType, checked: false };
    const numberLabel = numberLabels[lineIdx] ?? null;
    const indentPx = getLineIndentPx(block.type, numberLabel, fontPx, measureWidth);
    const availableWidth = Math.max(60, maxWidth - indentPx);

    if (para.length === 0) {
      spans.push({
        start: paraStart,
        end: paraStart,
        text: '',
        lineIndex: lineIdx,
        blockType: block.type,
        checked: block.checked,
        numberLabel,
        indentPx,
        isFirstWrappedLine: true,
      });
    } else {
      const tokens: Array<{ start: number; end: number; text: string }> = [];
      const regex = /\s+|\S+/g;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(para)) !== null) {
        tokens.push({
          start: paraStart + m.index,
          end: paraStart + m.index + m[0].length,
          text: m[0],
        });
      }

      let firstForLogicalLine = true;
      let lineStart = -1;
      let lineEnd = -1;
      let lineText = '';

      const pushVisualSpan = (start: number, end: number, textVal: string) => {
        spans.push({
          start,
          end,
          text: textVal,
          lineIndex: lineIdx,
          blockType: block.type,
          checked: block.checked,
          numberLabel,
          indentPx,
          isFirstWrappedLine: firstForLogicalLine,
        });
        firstForLogicalLine = false;
      };

      const flushLine = () => {
        if (lineStart === -1) return;
        const trimmedEndText = lineText.trimEnd();
        const trimmedLen = trimmedEndText.length;
        if (trimmedLen > 0) {
          pushVisualSpan(lineStart, lineStart + trimmedLen, trimmedEndText);
        }
        lineStart = -1;
        lineEnd = -1;
        lineText = '';
      };

      for (const tok of tokens) {
        const candidate = lineText + tok.text;
        if (measureWidth(candidate, fontPx) <= availableWidth) {
          if (lineStart === -1) lineStart = tok.start;
          lineEnd = tok.end;
          lineText = candidate;
        } else if (measureWidth(tok.text, fontPx) > availableWidth) {
          if (tok.text.trim().length > 1) {
            forcedSplitTokens.add(`${lineIdx}:${tok.start}:${tok.text}`);
          }
          flushLine();
          let subStart = tok.start;
          let subText = '';
          for (let ci = 0; ci < tok.text.length; ci++) {
            const ch = tok.text[ci];
            if (measureWidth(subText + ch, fontPx) <= availableWidth) {
              subText += ch;
            } else {
              if (subText.length > 0) {
                pushVisualSpan(subStart, subStart + subText.length, subText);
                subStart += subText.length;
              }
              subText = ch;
            }
          }
          if (subText.length > 0) {
            lineStart = subStart;
            lineEnd = subStart + subText.length;
            lineText = subText;
          }
        } else {
          flushLine();
          const trimmedStartText = tok.text.trimStart();
          const trimDiff = tok.text.length - trimmedStartText.length;
          if (trimmedStartText.length > 0) {
            lineStart = tok.start + trimDiff;
            lineEnd = tok.end;
            lineText = trimmedStartText;
          }
        }
      }

      if (lineStart !== -1 && lineEnd > lineStart) {
        const trimmedEndText = lineText.trimEnd();
        pushVisualSpan(
          lineStart,
          lineStart + trimmedEndText.length,
          trimmedEndText
        );
      }
    }

    paraStart += para.length + 1;
  }

  return { spans, forcedSplitTokens };
}

function sliceLineSegments(
  fullSegments: ReadonlyArray<ColoredSegment>,
  lineStart: number,
  lineEnd: number,
  fallbackColor: string
): LineColorSegment[] {
  if (lineEnd <= lineStart) return [];
  const result: LineColorSegment[] = [];

  for (const seg of fullSegments) {
    if (seg.end <= lineStart) continue;
    if (seg.start >= lineEnd) break;
    const s = Math.max(seg.start, lineStart);
    const e = Math.min(seg.end, lineEnd);
    if (e > s) {
      result.push({
        text: seg.text.slice(s - seg.start, e - seg.start),
        color: seg.color,
      });
    }
  }

  if (result.length === 0) {
    return [{ text: '', color: fallbackColor }];
  }
  return result;
}

function getColorAtOffset(
  fullSegments: ReadonlyArray<ColoredSegment>,
  offset: number,
  fallbackColor: string
): string {
  for (const seg of fullSegments) {
    if (offset >= seg.start && offset < seg.end) {
      return seg.color;
    }
  }
  return fallbackColor;
}

function buildCheckboxHitZones(
  wrappedLines: ReadonlyArray<WrappedLineRange>,
  fontSizePx: number,
  padX: number,
  topY: number,
  noteSize: NoteSize,
  canvasSize: number
): NoteCheckboxHitZone[] {
  if (wrappedLines.length === 0) return [];

  const { width, height } = getNoteDimensions(noteSize);
  const lineHeight = fontSizePx * 1.18;
  const edgePad = Math.round((10 * canvasSize) / 512);

  const rowExtents = new Map<
    number,
    { yMinPx: number; yMaxPx: number; blockType: NoteBlockType }
  >();

  for (let i = 0; i < wrappedLines.length; i++) {
    const wl = wrappedLines[i];
    const rowTopPx = topY + i * lineHeight;
    const rowBottomPx = rowTopPx + lineHeight;
    const prev = rowExtents.get(wl.lineIndex);
    if (!prev) {
      rowExtents.set(wl.lineIndex, {
        yMinPx: rowTopPx,
        yMaxPx: rowBottomPx,
        blockType: wl.blockType,
      });
    } else {
      prev.yMaxPx = Math.max(prev.yMaxPx, rowBottomPx);
    }
  }

  const xMinPx = Math.max(0, padX - edgePad);
  const xMaxPx = Math.min(canvasSize, canvasSize - padX + edgePad);
  const xMin = (xMinPx / canvasSize - 0.5) * width;
  const xMax = (xMaxPx / canvasSize - 0.5) * width;

  const zones: NoteCheckboxHitZone[] = [];
  for (const [lineIndex, ext] of rowExtents.entries()) {
    if (ext.blockType !== 'check') continue;
    const yMin = (0.5 - ext.yMaxPx / canvasSize) * height;
    const yMax = (0.5 - ext.yMinPx / canvasSize) * height;
    zones.push({ lineIndex, xMin, xMax, yMin, yMax });
  }

  return zones;
}

/**
 * Converts a 2D point in board-plane world coordinates (x, y) into note-local coordinates
 * using the note's center (noteX, noteY) and Z-rotation in radians.
 */
export function worldPointToNoteLocal(
  worldX: number,
  worldY: number,
  noteX: number,
  noteY: number,
  rotationRad: number
): { x: number; y: number } {
  const dx = worldX - noteX;
  const dy = worldY - noteY;
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  return {
    x: dx * cos + dy * sin,
    y: -dx * sin + dy * cos,
  };
}

/**
 * Hit-tests note-local coordinates (localX, localY) against layout-derived checkbox hit zones.
 */
export function findCheckboxLineAtLocalPoint(
  localX: number,
  localY: number,
  hitZones: ReadonlyArray<NoteCheckboxHitZone>
): number | null {
  for (const z of hitZones) {
    if (
      localX >= z.xMin &&
      localX <= z.xMax &&
      localY >= z.yMin &&
      localY <= z.yMax
    ) {
      return z.lineIndex;
    }
  }
  return null;
}

/**
 * Computes word-wrapped lines with per-run colours and per-block list markers/indents
 * on the given square canvas size (default 1024px, or 512px for small distant notes).
 *
 * - `auto` selects the largest font size that fits all text inside the text area,
 *   capped at 40% of the text-area height per line and refusing avoidable mid-word breaks.
 * - Fixed sizes (`s`, `m`, `l`, `xl`) use larger, readable presets and shrink only on overflow.
 */
export function computeNoteTextLayout(params: {
  text: string;
  textSize: NoteTextSize;
  noteSize: NoteSize;
  fontFamily: NoteFontFamily;
  runs?: ReadonlyArray<ColorRun>;
  blocks?: ReadonlyArray<NoteBlock>;
  textColor?: string;
  canvasSize?: number;
  measureWidth?: WidthMeasurer;
}): NoteTextLayoutResult {
  const {
    text,
    textSize,
    noteSize,
    fontFamily,
    runs = [],
    blocks,
    textColor = DEFAULT_TEXT_COLOR,
    canvasSize = NOTE_CANVAS_SIZE,
    measureWidth = defaultApproximateWidth,
  } = params;

  const resScale = canvasSize / 512;
  const normBlocks = normalizeBlocks(blocks, text);
  const numberLabels = computeNumberLabels(normBlocks);
  const progress = getChecklistProgress(normBlocks);

  const noteWidth = NOTE_SIZE_DIMENSIONS[noteSize]?.width ?? NOTE_SIZE_DIMENSIONS.medium.width;
  const physicalScale = NOTE_SIZE_DIMENSIONS.medium.width / noteWidth;

  const scaleFactor = Math.min(1.15, Math.max(0.85, physicalScale));
  const padX = Math.round(34 * Math.min(1.2, Math.max(0.8, physicalScale)) * resScale);
  const baseTopY = Math.round(90 * scaleFactor * resScale);
  const progressClearanceY =
    progress.total > 0
      ? Math.max(baseTopY, Math.round(96 * scaleFactor * resScale))
      : baseTopY;
  const bottomPad = Math.round(42 * scaleFactor * resScale);
  const bottomY = canvasSize - bottomPad;
  const maxWidth = canvasSize - padX * 2;
  const maxHeight = bottomY - progressClearanceY;

  const familyFactor =
    fontFamily === 'permanent-marker' || fontFamily === 'ibm-plex-mono' ? 0.86 : 1.0;

  const lineHeightFactor = 1.18;
  // Auto cap: 40% of the text-area height per single line
  const autoMaxPx = Math.max(
    Math.round(MIN_BASE_FONT_PX * resScale),
    Math.floor((maxHeight / lineHeightFactor) * 0.4)
  );
  const minAllowed = Math.max(
    Math.round(12 * resScale),
    Math.round(MIN_BASE_FONT_PX * Math.min(1, physicalScale) * resScale)
  );

  const targetSizePx =
    textSize === 'auto'
      ? autoMaxPx
      : Math.max(
          minAllowed,
          Math.round(BASE_FIXED_FONT_PX[textSize] * physicalScale * familyFactor * resScale)
        );

  const hasNonTextBlocks = normBlocks.some((b) => b.type !== 'text');
  if (text.trim().length === 0 && !hasNonTextBlocks) {
    return {
      fontSizePx: targetSizePx,
      targetSizePx,
      canvasSize,
      lines: [],
      reduced: false,
      padX,
      topY: progressClearanceY,
      bottomPad,
      maxWidth,
      progress,
      checkboxHitZones: [],
    };
  }

  const fullSegments = buildColoredSegments(text, runs, textColor);
  const lineStartOffsets = getLineRanges(text).map((r) => r.start);

  const attachMetadata = (spans: RawLineSpan[]): WrappedLineRange[] =>
    spans.map((sp) => {
      const lineStartOffset = lineStartOffsets[sp.lineIndex] ?? sp.start;
      return {
        ...sp,
        segments: sliceLineSegments(fullSegments, sp.start, sp.end, textColor),
        markerColor: getColorAtOffset(fullSegments, lineStartOffset, textColor),
      };
    });

  if (textSize === 'auto') {
    // Identify tokens that cannot fit without splitting even at minAllowed (e.g. massive unspaced strings)
    const minWrap = wrapTextToLineSpans(
      text,
      normBlocks,
      numberLabels,
      maxWidth,
      minAllowed,
      measureWidth
    );
    const unavoidableLongTokens = minWrap.forcedSplitTokens;

    const fitsAt = (fontSize: number): WrapResult | null => {
      const res = wrapTextToLineSpans(
        text,
        normBlocks,
        numberLabels,
        maxWidth,
        fontSize,
        measureWidth
      );
      const totalH = res.spans.length * fontSize * lineHeightFactor;
      if (totalH > maxHeight) return null;

      // Forbid breaking normal words in the middle unless the token exceeds available width at minAllowed
      for (const tokKey of res.forcedSplitTokens) {
        if (!unavoidableLongTokens.has(tokKey)) {
          return null;
        }
      }
      return res;
    };

    let lo = minAllowed;
    let hi = autoMaxPx;
    let bestFontSize = minAllowed;
    let bestWrap: WrapResult = minWrap;

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const res = fitsAt(mid);
      if (res) {
        bestFontSize = mid;
        bestWrap = res;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const totalHAtBest = bestWrap.spans.length * bestFontSize * lineHeightFactor;
    const finalSpans =
      totalHAtBest > maxHeight
        ? bestWrap.spans.slice(
            0,
            Math.max(1, Math.floor(maxHeight / (bestFontSize * lineHeightFactor)))
          )
        : bestWrap.spans;

    const wrapped = attachMetadata(finalSpans);
    return {
      fontSizePx: bestFontSize,
      targetSizePx,
      canvasSize,
      lines: wrapped,
      reduced: false,
      padX,
      topY: progressClearanceY,
      bottomPad,
      maxWidth,
      progress,
      checkboxHitZones: buildCheckboxHitZones(
        wrapped,
        bestFontSize,
        padX,
        progressClearanceY,
        noteSize,
        canvasSize
      ),
    };
  }

  // Fixed sizes (S, M, L, XL): keep target size unless text overflows maxHeight
  const step = Math.max(1, Math.round(2 * resScale));
  for (let fontSize = targetSizePx; fontSize >= minAllowed; fontSize -= step) {
    const { spans } = wrapTextToLineSpans(
      text,
      normBlocks,
      numberLabels,
      maxWidth,
      fontSize,
      measureWidth
    );
    const totalH = spans.length * fontSize * lineHeightFactor;
    if (totalH <= maxHeight) {
      const wrapped = attachMetadata(spans);
      return {
        fontSizePx: fontSize,
        targetSizePx,
        canvasSize,
        lines: wrapped,
        reduced: fontSize < targetSizePx,
        padX,
        topY: progressClearanceY,
        bottomPad,
        maxWidth,
        progress,
        checkboxHitZones: buildCheckboxHitZones(
          wrapped,
          fontSize,
          padX,
          progressClearanceY,
          noteSize,
          canvasSize
        ),
      };
    }
  }

  const fallback = wrapTextToLineSpans(
    text,
    normBlocks,
    numberLabels,
    maxWidth,
    minAllowed,
    measureWidth
  );
  const maxLines = Math.max(1, Math.floor(maxHeight / (minAllowed * lineHeightFactor)));
  const wrapped = attachMetadata(fallback.spans.slice(0, maxLines));
  return {
    fontSizePx: minAllowed,
    targetSizePx,
    canvasSize,
    lines: wrapped,
    reduced: true,
    padX,
    topY: progressClearanceY,
    bottomPad,
    maxWidth,
    progress,
    checkboxHitZones: buildCheckboxHitZones(
      wrapped,
      minAllowed,
      padX,
      progressClearanceY,
      noteSize,
      canvasSize
    ),
  };
}

export const MAX_LAYOUT_CACHE_ENTRIES = 200;
const layoutLruCache = new Map<string, NoteTextLayoutResult>();
let layoutFontCacheVersion = 0;

export function bumpLayoutFontCacheVersion(): void {
  layoutFontCacheVersion += 1;
  layoutLruCache.clear();
}

export function clearNoteTextLayoutCache(): void {
  layoutLruCache.clear();
}

export function getNoteTextLayoutCacheSize(): number {
  return layoutLruCache.size;
}

export interface CachedNoteTextLayoutParams {
  text: string;
  textSize: NoteTextSize;
  noteSize: NoteSize;
  fontFamily: NoteFontFamily;
  bold: boolean;
  italic: boolean;
  align: NoteAlign;
  runs?: ReadonlyArray<ColorRun>;
  blocks?: ReadonlyArray<NoteBlock>;
  textColor?: string;
  canvasSize?: number;
  measureWidth?: WidthMeasurer;
}

export function getNoteTextLayoutCacheKey(
  params: CachedNoteTextLayoutParams
): string {
  const canvasSize = params.canvasSize ?? NOTE_CANVAS_SIZE;
  const ink = sanitizeNoteTextColor(params.textColor ?? DEFAULT_TEXT_COLOR);
  const normRuns = normalizeRuns(params.runs ?? [], params.text.length, ink);
  const runsKey = normRuns.map((r) => `${r.start}-${r.end}-${r.color}`).join(',');
  const normBlocks = normalizeBlocks(params.blocks, params.text);
  const blocksKey = normBlocks
    .map((b) => (b.type === 'check' ? `c${b.checked ? '1' : '0'}` : b.type[0]))
    .join(',');

  return [
    layoutFontCacheVersion,
    canvasSize,
    params.noteSize,
    params.fontFamily,
    params.textSize,
    params.bold ? 'B' : 'b',
    params.italic ? 'I' : 'i',
    params.align,
    ink,
    runsKey,
    blocksKey,
    params.text,
  ].join('::');
}

/**
 * Memoizes note text layout across the WYSIWYG editor and 3D texture drawer
 * in a 200-entry LRU cache keyed by (text, runs, blocks, font, size, bold, italic, align, noteSize).
 */
export function getCachedNoteTextLayout(
  params: CachedNoteTextLayoutParams
): NoteTextLayoutResult {
  const key = getNoteTextLayoutCacheKey(params);
  const existing = layoutLruCache.get(key);
  if (existing) {
    layoutLruCache.delete(key);
    layoutLruCache.set(key, existing);
    return existing;
  }

  const computed = computeNoteTextLayout({
    text: params.text,
    textSize: params.textSize,
    noteSize: params.noteSize,
    fontFamily: params.fontFamily,
    runs: params.runs,
    blocks: params.blocks,
    textColor: params.textColor,
    canvasSize: params.canvasSize,
    measureWidth: params.measureWidth,
  });

  if (layoutLruCache.size >= MAX_LAYOUT_CACHE_ENTRIES) {
    const oldestKey = layoutLruCache.keys().next().value;
    if (oldestKey !== undefined) {
      layoutLruCache.delete(oldestKey);
    }
  }
  layoutLruCache.set(key, computed);
  return computed;
}
