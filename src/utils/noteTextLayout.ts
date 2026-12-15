import {
  NOTE_SIZE_DIMENSIONS,
  type ColorRun,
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
import { DEFAULT_TEXT_COLOR } from './noteColors';
import { buildColoredSegments, type ColoredSegment } from './noteRuns';

export const NOTE_CANVAS_SIZE = 512;

const BASE_FIXED_FONT_PX: Record<Exclude<NoteTextSize, 'auto'>, number> = {
  s: 22,
  m: 30,
  l: 38,
  xl: 48,
};

const AUTO_MAX_FONT_PX = 46;
const MIN_FONT_PX = 14;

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
  lines: WrappedLineRange[];
  reduced: boolean;
  padX: number;
  topY: number;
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

function getLineIndentPx(
  blockType: NoteBlockType,
  numberLabel: number | null,
  fontPx: number,
  measureWidth: WidthMeasurer
): number {
  if (blockType === 'text') return 0;
  if (blockType === 'bullet') return Math.round(fontPx * 0.85);
  if (blockType === 'check') return Math.round(fontPx * 1.1);
  // Numbered marker ("1.", "12.", etc.) + trailing gap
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
): RawLineSpan[] {
  const spans: RawLineSpan[] = [];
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

  return spans;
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
  noteSize: NoteSize
): NoteCheckboxHitZone[] {
  if (wrappedLines.length === 0) return [];

  const { width, height } = getNoteDimensions(noteSize);
  const lineHeight = fontSizePx * 1.18;

  // Group visual rows by logical lineIndex for check lines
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

  const xMinPx = Math.max(0, padX - 10);
  const xMaxPx = Math.min(NOTE_CANVAS_SIZE, NOTE_CANVAS_SIZE - padX + 10);
  const xMin = (xMinPx / NOTE_CANVAS_SIZE - 0.5) * width;
  const xMax = (xMaxPx / NOTE_CANVAS_SIZE - 0.5) * width;

  const zones: NoteCheckboxHitZone[] = [];
  for (const [lineIndex, ext] of rowExtents.entries()) {
    if (ext.blockType !== 'check') continue;
    const yMin = (0.5 - ext.yMaxPx / NOTE_CANVAS_SIZE) * height;
    const yMax = (0.5 - ext.yMinPx / NOTE_CANVAS_SIZE) * height;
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
 * on the 512x512 note canvas, returning layout-derived checkbox hit rectangles in note-local units.
 */
export function computeNoteTextLayout(params: {
  text: string;
  textSize: NoteTextSize;
  noteSize: NoteSize;
  fontFamily: NoteFontFamily;
  runs?: ReadonlyArray<ColorRun>;
  blocks?: ReadonlyArray<NoteBlock>;
  textColor?: string;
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
    measureWidth = defaultApproximateWidth,
  } = params;

  const normBlocks = normalizeBlocks(blocks, text);
  const numberLabels = computeNumberLabels(normBlocks);
  const progress = getChecklistProgress(normBlocks);

  const noteWidth = NOTE_SIZE_DIMENSIONS[noteSize]?.width ?? NOTE_SIZE_DIMENSIONS.medium.width;
  const physicalScale = NOTE_SIZE_DIMENSIONS.medium.width / noteWidth;

  const scaleFactor = Math.min(1.15, Math.max(0.85, physicalScale));
  const padX = Math.round(34 * Math.min(1.2, Math.max(0.8, physicalScale)));
  const baseTopY = Math.round(90 * scaleFactor);
  // Keep top-right progress badge strictly clear of both push-pin and text area
  const progressClearanceY =
    progress.total > 0 ? Math.max(baseTopY, Math.round(96 * scaleFactor)) : baseTopY;
  const bottomY = NOTE_CANVAS_SIZE - Math.round(42 * scaleFactor);
  const maxWidth = NOTE_CANVAS_SIZE - padX * 2;
  const maxHeight = bottomY - progressClearanceY;

  const familyFactor =
    fontFamily === 'permanent-marker' || fontFamily === 'ibm-plex-mono' ? 0.86 : 1.0;

  const targetSizePx =
    textSize === 'auto'
      ? Math.round(AUTO_MAX_FONT_PX * physicalScale * familyFactor)
      : Math.max(
          MIN_FONT_PX,
          Math.round(BASE_FIXED_FONT_PX[textSize] * physicalScale * familyFactor)
        );

  const hasNonTextBlocks = normBlocks.some((b) => b.type !== 'text');
  if (text.trim().length === 0 && !hasNonTextBlocks) {
    return {
      fontSizePx: targetSizePx,
      targetSizePx,
      lines: [],
      reduced: false,
      padX,
      topY: progressClearanceY,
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

  const minAllowed = Math.max(12, Math.round(MIN_FONT_PX * Math.min(1, physicalScale)));
  const lineHeightFactor = 1.18;

  for (let fontSize = targetSizePx; fontSize >= minAllowed; fontSize -= 2) {
    const spans = wrapTextToLineSpans(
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
        lines: wrapped,
        reduced: textSize !== 'auto' && fontSize < targetSizePx,
        padX,
        topY: progressClearanceY,
        progress,
        checkboxHitZones: buildCheckboxHitZones(
          wrapped,
          fontSize,
          padX,
          progressClearanceY,
          noteSize
        ),
      };
    }
  }

  const fallbackSpans = wrapTextToLineSpans(
    text,
    normBlocks,
    numberLabels,
    maxWidth,
    minAllowed,
    measureWidth
  );
  const maxLines = Math.max(1, Math.floor(maxHeight / (minAllowed * lineHeightFactor)));
  const wrapped = attachMetadata(fallbackSpans.slice(0, maxLines));
  return {
    fontSizePx: minAllowed,
    targetSizePx,
    lines: wrapped,
    reduced: textSize !== 'auto',
    padX,
    topY: progressClearanceY,
    progress,
    checkboxHitZones: buildCheckboxHitZones(
      wrapped,
      minAllowed,
      padX,
      progressClearanceY,
      noteSize
    ),
  };
}
