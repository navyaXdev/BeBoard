import {
  type BoardBounds,
  FRAME_OVERLAP,
  clampNumber,
} from '../types/board';
import {
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  MAX_TEXTBOX_CHARS,
  MAX_TEXTBOX_LINES,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  TEXTBOX_MAX_HEIGHT,
  TEXTBOX_MAX_WIDTH,
  TEXTBOX_MIN_HEIGHT,
  TEXTBOX_MIN_WIDTH,
  type TextBoxBlock,
  type TextBoxFontFamily,
  type TextBoxFormatRun,
  type TextBoxTextStyle,
  getTextBoxStyleOption,
  resolveTextBoxFontFace,
} from '../types/textBox';
import {
  computeTextBoxNumberLabels,
  createDefaultTextBoxBlock,
  normalizeTextBoxBlocks,
} from './textBoxBlocks';
import { buildTextBoxStyledSegments } from './textBoxRuns';

export const TEXTBOX_BOARD_EDGE_PADDING = FRAME_OVERLAP + 0.06;

export interface WrappedStyledSpan {
  text: string;
  color: string;
  fontFamily: TextBoxFontFamily;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  fontSize: number;
  textStyle: TextBoxTextStyle;
  widthUnits: number;
}

export interface WrappedStyledLine {
  spans: WrappedStyledSpan[];
  widthUnits: number;
  maxFontSizeUnits: number;
  lineHeightUnits: number;
  logicalLineIndex: number;
  isFirstVisualLineOfLogical: boolean;
  indentUnits: number;
  block: TextBoxBlock;
  numberLabel: number | null;
}

export interface TextBoxCheckboxHitRect {
  lineIndex: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

let cachedMeasureCtx: CanvasRenderingContext2D | null = null;
function measureSegmentWithCanvas(
  str: string,
  fontFamily: TextBoxFontFamily,
  bold: boolean,
  italic: boolean,
  fontSizeUnits: number
): number {
  if (typeof document !== 'undefined') {
    if (!cachedMeasureCtx) {
      const c = document.createElement('canvas');
      cachedMeasureCtx = c.getContext('2d');
    }
    if (cachedMeasureCtx) {
      const face = resolveTextBoxFontFace(fontFamily, bold, italic);
      const refPx = 100;
      cachedMeasureCtx.font = `${face.style} ${face.weight} ${refPx}px ${face.cssFamily}`;
      return (cachedMeasureCtx.measureText(str).width / refPx) * fontSizeUnits;
    }
  }
  const baseFactor =
    fontFamily === 'ibm-plex-mono' ? 0.58 : fontFamily === 'caveat' ? 0.44 : 0.48;
  const factor = bold ? baseFactor * 1.06 : baseFactor;
  return str.length * fontSizeUnits * factor;
}

export function clampTextBoxText(text: string): string {
  const cleaned = text.replace(/\r/g, '');
  const lines = cleaned.split('\n').slice(0, MAX_TEXTBOX_LINES);
  return lines.join('\n').slice(0, MAX_TEXTBOX_CHARS);
}

/**
 * Returns true if `(x, y)` sits inside the visible green writing surface of the board,
 * strictly excluding the wooden frame overlap perimeter.
 */
export function isPointInsideVisibleBoardSurface(
  x: number,
  y: number,
  bounds: BoardBounds
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return (
    x > bounds.left + FRAME_OVERLAP &&
    x < bounds.right - FRAME_OVERLAP &&
    y > bounds.bottom + FRAME_OVERLAP &&
    y < bounds.top - FRAME_OVERLAP
  );
}

/**
 * Clamps a newly created or moved text box within the safe writing surface of `bounds`.
 * Existing text boxes are NEVER shifted automatically when board edges resize.
 */
export function clampTextBoxToBoard(
  x: number,
  y: number,
  width: number,
  height: number,
  bounds: BoardBounds
): { x: number; y: number } {
  const halfW = Math.max(0.15, width / 2) + TEXTBOX_BOARD_EDGE_PADDING;
  const halfH = Math.max(0.15, height / 2) + TEXTBOX_BOARD_EDGE_PADDING;
  const minX = bounds.left + halfW;
  const maxX = bounds.right - halfW;
  const minY = bounds.bottom + halfH;
  const maxY = bounds.top - halfH;

  const cx = minX > maxX ? (bounds.left + bounds.right) / 2 : clampNumber(x, minX, maxX);
  const cy = minY > maxY ? (bounds.bottom + bounds.top) / 2 : clampNumber(y, minY, maxY);
  return { x: cx, y: cy };
}

export function getTextBoxBlockIndentUnits(
  blockType: TextBoxBlock['type'],
  refFontSizeUnits: number
): number {
  if (blockType === 'text') return 0;
  if (blockType === 'number') return refFontSizeUnits * 1.45;
  return refFontSizeUnits * 1.25;
}

/**
 * Wraps multiline rich text into visual lines with per-span styles and per-line block markers.
 */
export function layoutStyledTextLines(params: {
  text: string;
  runs: ReadonlyArray<TextBoxFormatRun>;
  blocks?: ReadonlyArray<TextBoxBlock>;
  defaultColor?: string;
  defaultFont?: TextBoxFontFamily;
  defaultBold?: boolean;
  defaultItalic?: boolean;
  defaultUnderline?: boolean;
  defaultStrike?: boolean;
  defaultTextStyle?: TextBoxTextStyle;
  fontSize?: number;
  maxInnerWidth: number;
  measureSpan?: (
    text: string,
    fontFamily: TextBoxFontFamily,
    bold: boolean,
    italic: boolean,
    fontSize: number
  ) => number;
}): WrappedStyledLine[] {
  const cleaned = clampTextBoxText(params.text);
  const fontSize = params.fontSize ?? TEXTBOX_DEFAULT_FONT_SIZE;
  const defaultColor = params.defaultColor ?? TEXTBOX_DEFAULT_COLOR;
  const defaultFont = params.defaultFont ?? DEFAULT_TEXTBOX_FONT_FAMILY;
  const defaultBold = params.defaultBold ?? false;
  const defaultItalic = params.defaultItalic ?? false;
  const defaultUnderline = params.defaultUnderline ?? false;
  const defaultStrike = params.defaultStrike ?? false;
  const defaultTextStyle = params.defaultTextStyle ?? DEFAULT_TEXTBOX_TEXT_STYLE;
  const defaultLineMult = getTextBoxStyleOption(defaultTextStyle).lineHeight;

  const normBlocks = normalizeTextBoxBlocks(params.blocks, cleaned);
  const numberLabels = computeTextBoxNumberLabels(normBlocks);

  const measure =
    params.measureSpan ??
    ((s, ff, b, it, sz) => measureSegmentWithCanvas(s, ff, b, it, sz));

  const styledSegs = buildTextBoxStyledSegments(
    cleaned,
    params.runs,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    fontSize,
    defaultTextStyle,
    defaultStrike
  );

  type SpanToken = {
    text: string;
    color: string;
    fontFamily: TextBoxFontFamily;
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    fontSize: number;
    textStyle: TextBoxTextStyle;
  };

  // Split flat segments into logical lines (`\n`)
  const logicalLines: SpanToken[][] = [[]];
  for (const seg of styledSegs) {
    const parts = seg.text.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) logicalLines.push([]);
      if (parts[i].length > 0) {
        logicalLines[logicalLines.length - 1].push({
          text: parts[i],
          color: seg.color,
          fontFamily: seg.fontFamily,
          bold: seg.bold,
          italic: seg.italic,
          underline: seg.underline,
          strike: seg.strike,
          fontSize: seg.fontSize,
          textStyle: seg.textStyle,
        });
      }
    }
  }

  const out: WrappedStyledLine[] = [];

  for (let lineIdx = 0; lineIdx < logicalLines.length; lineIdx++) {
    const lineParts = logicalLines[lineIdx];
    const block = normBlocks[lineIdx] ?? createDefaultTextBoxBlock();
    const numberLabel = numberLabels[lineIdx] ?? null;
    const lineLeadFont = lineParts[0]?.fontSize ?? fontSize;
    const indentUnits = getTextBoxBlockIndentUnits(block.type, lineLeadFont);
    const wrapLimit = Math.max(0.25, params.maxInnerWidth - indentUnits);
    let emittedForLogical = 0;

    if (lineParts.length === 0) {
      out.push({
        spans: [],
        widthUnits: 0,
        maxFontSizeUnits: fontSize,
        lineHeightUnits: fontSize * defaultLineMult,
        logicalLineIndex: lineIdx,
        isFirstVisualLineOfLogical: true,
        indentUnits,
        block,
        numberLabel,
      });
      continue;
    }

    const tokens: SpanToken[] = [];
    for (const part of lineParts) {
      const sub = part.text.split(/(\s+)/);
      for (const s of sub) {
        if (s.length > 0) {
          tokens.push({ ...part, text: s });
        }
      }
    }

    let currentSpans: WrappedStyledSpan[] = [];
    let currentWidth = 0;

    const pushSpan = (tok: SpanToken, w: number) => {
      const prev = currentSpans[currentSpans.length - 1];
      if (
        prev &&
        prev.color === tok.color &&
        prev.fontFamily === tok.fontFamily &&
        prev.bold === tok.bold &&
        prev.italic === tok.italic &&
        prev.underline === tok.underline &&
        prev.strike === tok.strike &&
        prev.textStyle === tok.textStyle &&
        Math.abs(prev.fontSize - tok.fontSize) < 0.0005
      ) {
        prev.text += tok.text;
        prev.widthUnits += w;
      } else {
        currentSpans.push({ ...tok, widthUnits: w });
      }
      currentWidth += w;
    };

    const flushLine = () => {
      while (currentSpans.length > 0) {
        const last = currentSpans[currentSpans.length - 1];
        const trimmed = last.text.trimEnd();
        if (trimmed.length === last.text.length) break;
        if (trimmed.length === 0) {
          currentWidth -= last.widthUnits;
          currentSpans.pop();
        } else {
          const newW = measure(
            trimmed,
            last.fontFamily,
            last.bold,
            last.italic,
            last.fontSize
          );
          currentWidth = currentWidth - last.widthUnits + newW;
          last.text = trimmed;
          last.widthUnits = newW;
          break;
        }
      }

      let maxFontSizeUnits = 0;
      let lineHeightUnits = 0;
      for (const sp of currentSpans) {
        if (sp.fontSize > maxFontSizeUnits) maxFontSizeUnits = sp.fontSize;
        const lh = sp.fontSize * getTextBoxStyleOption(sp.textStyle).lineHeight;
        if (lh > lineHeightUnits) lineHeightUnits = lh;
      }
      if (maxFontSizeUnits <= 0) {
        maxFontSizeUnits = fontSize;
        lineHeightUnits = fontSize * defaultLineMult;
      }

      out.push({
        spans: currentSpans,
        widthUnits: Math.max(0, currentWidth),
        maxFontSizeUnits,
        lineHeightUnits,
        logicalLineIndex: lineIdx,
        isFirstVisualLineOfLogical: emittedForLogical === 0,
        indentUnits,
        block,
        numberLabel,
      });
      emittedForLogical += 1;
      currentSpans = [];
      currentWidth = 0;
    };

    for (const tok of tokens) {
      const w = measure(tok.text, tok.fontFamily, tok.bold, tok.italic, tok.fontSize);
      if (currentWidth + w <= wrapLimit || /^\s+$/.test(tok.text)) {
        if (/^\s+$/.test(tok.text) && currentSpans.length === 0) {
          continue;
        }
        pushSpan(tok, w);
        continue;
      }

      if (currentSpans.length > 0) {
        flushLine();
      }

      if (w <= wrapLimit) {
        pushSpan(tok, w);
      } else {
        let buf = '';
        let bufW = 0;
        for (const ch of tok.text) {
          const nextBuf = buf + ch;
          const nextW = measure(nextBuf, tok.fontFamily, tok.bold, tok.italic, tok.fontSize);
          if (buf.length > 0 && currentWidth + nextW > wrapLimit) {
            pushSpan({ ...tok, text: buf }, bufW);
            flushLine();
            buf = ch;
            bufW = measure(ch, tok.fontFamily, tok.bold, tok.italic, tok.fontSize);
          } else {
            buf = nextBuf;
            bufW = nextW;
          }
        }
        if (buf.length > 0) {
          pushSpan({ ...tok, text: buf }, bufW);
        }
      }
    }

    flushLine();
  }

  return out.length > 0
    ? out
    : [
        {
          spans: [],
          widthUnits: 0,
          maxFontSizeUnits: fontSize,
          lineHeightUnits: fontSize * defaultLineMult,
          logicalLineIndex: 0,
          isFirstVisualLineOfLogical: true,
          indentUnits: 0,
          block: createDefaultTextBoxBlock(),
          numberLabel: null,
        },
      ];
}

/**
 * Computes snug world-space dimensions around styled multiline text + list gutters.
 */
export function estimateTextBoxWorldSize(
  text: string,
  fontSize = TEXTBOX_DEFAULT_FONT_SIZE,
  runs: ReadonlyArray<TextBoxFormatRun> = [],
  defaultColor = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  hasBoxChrome = false,
  defaultUnderline = false,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false,
  blocks?: ReadonlyArray<TextBoxBlock>
): { width: number; height: number } {
  const padX = Math.max(0.14, fontSize * (hasBoxChrome ? 0.95 : 0.65));
  const padY = Math.max(0.10, fontSize * (hasBoxChrome ? 0.65 : 0.45));
  const maxInnerWidth = Math.max(TEXTBOX_MIN_WIDTH - padX, TEXTBOX_MAX_WIDTH - padX);

  const wrapped = layoutStyledTextLines({
    text,
    runs,
    blocks,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultStrike,
    defaultTextStyle,
    fontSize,
    maxInnerWidth,
  });

  let maxLineW = 0;
  let totalLineH = 0;
  let maxSpanFont = fontSize;
  for (const line of wrapped) {
    const totalW = line.indentUnits + line.widthUnits;
    if (totalW > maxLineW) maxLineW = totalW;
    if (line.maxFontSizeUnits > maxSpanFont) maxSpanFont = line.maxFontSizeUnits;
    totalLineH += line.lineHeightUnits;
  }

  const effectivePadX = Math.max(padX, maxSpanFont * (hasBoxChrome ? 0.85 : 0.55));
  const effectivePadY = Math.max(padY, maxSpanFont * (hasBoxChrome ? 0.55 : 0.35));

  const width = Math.max(
    TEXTBOX_MIN_WIDTH,
    Math.min(TEXTBOX_MAX_WIDTH, maxLineW + effectivePadX)
  );
  const height = Math.max(
    TEXTBOX_MIN_HEIGHT,
    Math.min(TEXTBOX_MAX_HEIGHT, totalLineH + effectivePadY)
  );
  return {
    width: Math.round(width * 1000) / 1000,
    height: Math.round(height * 1000) / 1000,
  };
}

/**
 * Computes box-local world rectangles for checkbox markers so 3D board clicks
 * on `[ ]` toggle checkbox state without hard-coding UV offsets.
 */
export function computeTextBoxCheckboxRects(params: {
  text: string;
  runs: ReadonlyArray<TextBoxFormatRun>;
  blocks: ReadonlyArray<TextBoxBlock>;
  color: string;
  fontFamily: TextBoxFontFamily;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  textStyle: TextBoxTextStyle;
  align: 'left' | 'center' | 'right';
  fontSize: number;
  width: number;
  height: number;
  hasChrome: boolean;
}): TextBoxCheckboxHitRect[] {
  const padX = Math.max(
    params.hasChrome ? 14 / 256 : 10 / 256,
    params.fontSize * (params.hasChrome ? 0.42 : 0.25)
  );
  const padY = Math.max(
    params.hasChrome ? 10 / 256 : 8 / 256,
    params.fontSize * (params.hasChrome ? 0.28 : 0.18)
  );
  const maxTextW = Math.max(0.1, params.width - padX * 2);

  const lines = layoutStyledTextLines({
    text: params.text,
    runs: params.runs,
    blocks: params.blocks,
    defaultColor: params.color,
    defaultFont: params.fontFamily,
    defaultBold: params.bold,
    defaultItalic: params.italic,
    defaultUnderline: params.underline,
    defaultStrike: params.strike,
    defaultTextStyle: params.textStyle,
    fontSize: params.fontSize,
    maxInnerWidth: maxTextW,
  });

  const rects: TextBoxCheckboxHitRect[] = [];
  let curTopFromBoxTop = padY;
  for (const line of lines) {
    if (curTopFromBoxTop > params.height - padY * 0.25) break;
    if (line.isFirstVisualLineOfLogical && line.block.type === 'check') {
      const totalLineW = line.indentUnits + line.widthUnits;
      let startXFromBoxLeft = padX;
      if (params.align === 'center') {
        startXFromBoxLeft = padX + Math.max(0, (maxTextW - totalLineW) / 2);
      } else if (params.align === 'right') {
        startXFromBoxLeft = padX + Math.max(0, maxTextW - totalLineW);
      }

      const boxSize = Math.max(0.12, line.maxFontSizeUnits * 0.78);
      const localMinX = -params.width / 2 + startXFromBoxLeft - 0.04;
      const localMaxX = localMinX + boxSize + 0.12;
      const localMaxY = params.height / 2 - curTopFromBoxTop + 0.04;
      const localMinY = localMaxY - Math.max(boxSize + 0.08, line.lineHeightUnits);

      rects.push({
        lineIndex: line.logicalLineIndex,
        minX: localMinX,
        maxX: localMaxX,
        minY: localMinY,
        maxY: localMaxY,
      });
    }
    curTopFromBoxTop += Math.max(params.fontSize * 0.9, line.lineHeightUnits);
  }
  return rects;
}

export interface EmptyBoardDoubleClickContext {
  deltaPx: number;
  isPrimaryBoardHit: boolean;
  x: number;
  y: number;
  bounds: BoardBounds;
  isViewerOpen: boolean;
  ropeMode: boolean;
  isDraggingAny: boolean;
}

/**
 * Strict pure guard verifying empty-board double-click intent:
 * rejects drags, non-front object hits (notes/photos/docs/ropes/handles/textboxes),
 * frame overlap edges, active modals/viewers, and rope-connection mode.
 */
export function canCreateTextBoxOnBoardDoubleClick(
  ctx: EmptyBoardDoubleClickContext
): boolean {
  if (ctx.deltaPx > 6) return false;
  if (!ctx.isPrimaryBoardHit) return false;
  if (ctx.isViewerOpen) return false;
  if (ctx.ropeMode) return false;
  if (ctx.isDraggingAny) return false;
  if (!isPointInsideVisibleBoardSurface(ctx.x, ctx.y, ctx.bounds)) return false;
  return true;
}
