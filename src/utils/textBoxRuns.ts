import {
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  type TextBoxFontFamily,
  type TextBoxFormatRun,
  type TextBoxTextStyle,
  clampWorldFontSize,
  getTextBoxStyleOption,
  isValidTextBoxFontFamily,
  isValidTextBoxTextStyle,
} from '../types/textBox';
import { normalizeHexColor } from './noteColors';

export interface StyledTextSegment {
  start: number;
  end: number;
  text: string;
  color: string;
  fontFamily: TextBoxFontFamily;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  fontSize: number;
  textStyle: TextBoxTextStyle;
  isDefaultColor: boolean;
  isDefaultFont: boolean;
  isDefaultBold: boolean;
  isDefaultItalic: boolean;
  isDefaultUnderline: boolean;
  isDefaultStrike: boolean;
  isDefaultFontSize: boolean;
  isDefaultTextStyle: boolean;
}

export interface TextBoxSelectionStyleState {
  color: string | null;
  isColorMixed: boolean;
  fontFamily: TextBoxFontFamily | null;
  isFontMixed: boolean;
  bold: boolean | null;
  isBoldMixed: boolean;
  italic: boolean | null;
  isItalicMixed: boolean;
  underline: boolean | null;
  isUnderlineMixed: boolean;
  strike: boolean | null;
  isStrikeMixed: boolean;
  fontSize: number | null;
  isFontSizeMixed: boolean;
  textStyle: TextBoxTextStyle | null;
  isTextStyleMixed: boolean;
  hasCustomFormatting: boolean;
}

function resolveColor(hex: string | undefined, fallback: string): string {
  return (
    (hex ? normalizeHexColor(hex) : null) ??
    normalizeHexColor(fallback) ??
    TEXTBOX_DEFAULT_COLOR
  );
}

function fontSizesMatch(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.0005;
}

/**
 * Normalizes formatting runs over plain text `[0..textLength]`:
 * - Clamps ranges, drops invalid/empty runs
 * - Resolves overlaps independently for color, fontFamily, bold, italic, underline, fontSize, and textStyle
 * - Strips attributes matching box defaults
 * - Sorts ascending and merges adjacent identical attribute slices
 */
export function normalizeTextBoxRuns(
  runs: ReadonlyArray<Partial<TextBoxFormatRun>> | undefined | null,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  if (textLength <= 0 || !Array.isArray(runs) || runs.length === 0) return [];

  const normDefaultColor = resolveColor(defaultColor, TEXTBOX_DEFAULT_COLOR);
  const normDefaultFont = isValidTextBoxFontFamily(defaultFont)
    ? defaultFont
    : DEFAULT_TEXTBOX_FONT_FAMILY;
  const normDefaultFontSize = clampWorldFontSize(defaultFontSize);
  const normDefaultTextStyle = isValidTextBoxTextStyle(defaultTextStyle)
    ? defaultTextStyle
    : DEFAULT_TEXTBOX_TEXT_STYLE;

  const valid: Array<{
    start: number;
    end: number;
    color?: string;
    fontFamily?: TextBoxFontFamily;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    fontSize?: number;
    textStyle?: TextBoxTextStyle;
  }> = [];

  for (const r of runs) {
    if (
      !r ||
      typeof r.start !== 'number' ||
      typeof r.end !== 'number' ||
      !Number.isFinite(r.start) ||
      !Number.isFinite(r.end)
    ) {
      continue;
    }
    const start = Math.max(0, Math.min(textLength, Math.floor(r.start)));
    const end = Math.max(0, Math.min(textLength, Math.floor(r.end)));
    if (end <= start) continue;

    const color =
      typeof r.color === 'string' ? normalizeHexColor(r.color) ?? undefined : undefined;
    const fontFamily = isValidTextBoxFontFamily(r.fontFamily) ? r.fontFamily : undefined;
    const bold = typeof r.bold === 'boolean' ? r.bold : undefined;
    const italic = typeof r.italic === 'boolean' ? r.italic : undefined;
    const underline = typeof r.underline === 'boolean' ? r.underline : undefined;
    const strike = typeof r.strike === 'boolean' ? r.strike : undefined;
    const fontSize =
      typeof r.fontSize === 'number' && Number.isFinite(r.fontSize)
        ? clampWorldFontSize(r.fontSize)
        : undefined;
    const textStyle = isValidTextBoxTextStyle(r.textStyle) ? r.textStyle : undefined;

    if (
      color === undefined &&
      fontFamily === undefined &&
      bold === undefined &&
      italic === undefined &&
      underline === undefined &&
      strike === undefined &&
      fontSize === undefined &&
      textStyle === undefined
    ) {
      continue;
    }
    valid.push({ start, end, color, fontFamily, bold, italic, underline, strike, fontSize, textStyle });
  }

  if (valid.length === 0) return [];

  const pointsSet = new Set<number>();
  for (const r of valid) {
    pointsSet.add(r.start);
    pointsSet.add(r.end);
  }
  const points = Array.from(pointsSet).sort((a, b) => a - b);

  const merged: TextBoxFormatRun[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const segStart = points[i];
    const segEnd = points[i + 1];
    if (segEnd <= segStart) continue;

    let winnerColor: string | undefined;
    let winnerFont: TextBoxFontFamily | undefined;
    let winnerBold: boolean | undefined;
    let winnerItalic: boolean | undefined;
    let winnerUnderline: boolean | undefined;
    let winnerStrike: boolean | undefined;
    let winnerFontSize: number | undefined;
    let winnerTextStyle: TextBoxTextStyle | undefined;

    for (let j = valid.length - 1; j >= 0; j--) {
      const r = valid[j];
      if (r.start <= segStart && r.end >= segEnd) {
        if (winnerColor === undefined && r.color !== undefined) winnerColor = r.color;
        if (winnerFont === undefined && r.fontFamily !== undefined) winnerFont = r.fontFamily;
        if (winnerBold === undefined && r.bold !== undefined) winnerBold = r.bold;
        if (winnerItalic === undefined && r.italic !== undefined) winnerItalic = r.italic;
        if (winnerUnderline === undefined && r.underline !== undefined)
          winnerUnderline = r.underline;
        if (winnerStrike === undefined && r.strike !== undefined) winnerStrike = r.strike;
        if (winnerFontSize === undefined && r.fontSize !== undefined)
          winnerFontSize = r.fontSize;
        if (winnerTextStyle === undefined && r.textStyle !== undefined)
          winnerTextStyle = r.textStyle;

        if (
          winnerColor !== undefined &&
          winnerFont !== undefined &&
          winnerBold !== undefined &&
          winnerItalic !== undefined &&
          winnerUnderline !== undefined &&
          winnerStrike !== undefined &&
          winnerFontSize !== undefined &&
          winnerTextStyle !== undefined
        ) {
          break;
        }
      }
    }

    const effColor =
      winnerColor && winnerColor !== normDefaultColor ? winnerColor : undefined;
    const effFont =
      winnerFont && winnerFont !== normDefaultFont ? winnerFont : undefined;
    const effBold =
      winnerBold !== undefined && winnerBold !== defaultBold ? winnerBold : undefined;
    const effItalic =
      winnerItalic !== undefined && winnerItalic !== defaultItalic ? winnerItalic : undefined;
    const effUnderline =
      winnerUnderline !== undefined && winnerUnderline !== defaultUnderline
        ? winnerUnderline
        : undefined;
    const effStrike =
      winnerStrike !== undefined && winnerStrike !== defaultStrike ? winnerStrike : undefined;
    const effFontSize =
      winnerFontSize !== undefined && !fontSizesMatch(winnerFontSize, normDefaultFontSize)
        ? winnerFontSize
        : undefined;
    const effTextStyle =
      winnerTextStyle !== undefined && winnerTextStyle !== normDefaultTextStyle
        ? winnerTextStyle
        : undefined;

    if (
      effColor === undefined &&
      effFont === undefined &&
      effBold === undefined &&
      effItalic === undefined &&
      effUnderline === undefined &&
      effStrike === undefined &&
      effFontSize === undefined &&
      effTextStyle === undefined
    ) {
      continue;
    }

    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.end === segStart &&
      prev.color === effColor &&
      prev.fontFamily === effFont &&
      prev.bold === effBold &&
      prev.italic === effItalic &&
      prev.underline === effUnderline &&
      prev.strike === effStrike &&
      (prev.fontSize === effFontSize ||
        (prev.fontSize !== undefined &&
          effFontSize !== undefined &&
          fontSizesMatch(prev.fontSize, effFontSize))) &&
      prev.textStyle === effTextStyle
    ) {
      prev.end = segEnd;
    } else {
      const entry: TextBoxFormatRun = { start: segStart, end: segEnd };
      if (effColor !== undefined) entry.color = effColor;
      if (effFont !== undefined) entry.fontFamily = effFont;
      if (effBold !== undefined) entry.bold = effBold;
      if (effItalic !== undefined) entry.italic = effItalic;
      if (effUnderline !== undefined) entry.underline = effUnderline;
      if (effStrike !== undefined) entry.strike = effStrike;
      if (effFontSize !== undefined) entry.fontSize = effFontSize;
      if (effTextStyle !== undefined) entry.textStyle = effTextStyle;
      merged.push(entry);
    }
  }

  return merged;
}

function appendRunPatch(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  patch: Partial<Omit<TextBoxFormatRun, 'start' | 'end'>>,
  textLength: number,
  defaultColor: string,
  defaultFont: TextBoxFontFamily,
  defaultBold: boolean,
  defaultItalic: boolean,
  defaultUnderline: boolean,
  defaultFontSize: number,
  defaultTextStyle: TextBoxTextStyle,
  defaultStrike = false
): TextBoxFormatRun[] {
  const s = Math.max(0, Math.min(textLength, Math.floor(start)));
  const e = Math.max(0, Math.min(textLength, Math.floor(end)));
  if (e <= s) {
    return normalizeTextBoxRuns(
      runs,
      textLength,
      defaultColor,
      defaultFont,
      defaultBold,
      defaultItalic,
      defaultUnderline,
      defaultFontSize,
      defaultTextStyle,
      defaultStrike
    );
  }
  return normalizeTextBoxRuns(
    [...runs, { start: s, end: e, ...patch }],
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxColorToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  color: string,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  const normColor = resolveColor(color, defaultColor);
  return appendRunPatch(
    runs,
    start,
    end,
    { color: normColor },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxFontToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  fontFamily: TextBoxFontFamily,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  return appendRunPatch(
    runs,
    start,
    end,
    { fontFamily },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxBoldToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  bold: boolean,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  return appendRunPatch(
    runs,
    start,
    end,
    { bold },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxItalicToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  italic: boolean,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  return appendRunPatch(
    runs,
    start,
    end,
    { italic },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxUnderlineToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  underline: boolean,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  return appendRunPatch(
    runs,
    start,
    end,
    { underline },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxStrikeToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  strike: boolean,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  return appendRunPatch(
    runs,
    start,
    end,
    { strike },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxFontSizeToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  fontSize: number,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  return appendRunPatch(
    runs,
    start,
    end,
    { fontSize: clampWorldFontSize(fontSize) },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function applyTextBoxTextStyleToRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  textStyle: TextBoxTextStyle,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  const preset = getTextBoxStyleOption(textStyle);
  return appendRunPatch(
    runs,
    start,
    end,
    {
      textStyle: preset.id,
      fontSize: preset.fontSize,
      bold: preset.bold,
      italic: preset.italic,
    },
    textLength,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

export function clearTextBoxFormattingInRange(
  runs: ReadonlyArray<TextBoxFormatRun>,
  start: number,
  end: number,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  const normDefaultColor = resolveColor(defaultColor, TEXTBOX_DEFAULT_COLOR);
  const normDefaultFont = isValidTextBoxFontFamily(defaultFont)
    ? defaultFont
    : DEFAULT_TEXTBOX_FONT_FAMILY;
  const normDefaultSize = clampWorldFontSize(defaultFontSize);

  return appendRunPatch(
    runs,
    start,
    end,
    {
      color: normDefaultColor,
      fontFamily: normDefaultFont,
      bold: defaultBold,
      italic: defaultItalic,
      underline: defaultUnderline,
      strike: defaultStrike,
      fontSize: normDefaultSize,
      textStyle: defaultTextStyle,
    },
    textLength,
    normDefaultColor,
    normDefaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    normDefaultSize,
    defaultTextStyle,
    defaultStrike
  );
}

/**
 * Aligns rich-text format runs when plain text changes from `oldText` to `newText`.
 */
export function alignTextBoxRunsToTextEdit(
  oldText: string,
  newText: string,
  oldRuns: ReadonlyArray<TextBoxFormatRun>,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxFormatRun[] {
  if (oldText === newText) {
    return normalizeTextBoxRuns(
      oldRuns,
      newText.length,
      defaultColor,
      defaultFont,
      defaultBold,
      defaultItalic,
      defaultUnderline,
      defaultFontSize,
      defaultTextStyle,
      defaultStrike
    );
  }
  if (oldRuns.length === 0 || newText.length === 0) {
    return [];
  }

  let prefix = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefix < minLen && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix++;
  }

  const delStart = prefix;
  const delEnd = oldText.length - suffix;
  const insLen = newText.length - prefix - suffix;
  const delta = insLen - (delEnd - delStart);

  const aligned: TextBoxFormatRun[] = [];

  for (const r of oldRuns) {
    if (r.end < delStart) {
      aligned.push({ ...r });
    } else if (r.end === delStart) {
      if (delEnd === delStart && insLen > 0) {
        aligned.push({ ...r, end: r.end + insLen });
      } else {
        aligned.push({ ...r });
      }
    } else if (r.start >= delEnd) {
      aligned.push({
        ...r,
        start: r.start + delta,
        end: r.end + delta,
      });
    } else if (r.start < delStart && r.end > delEnd) {
      aligned.push({
        ...r,
        end: r.end + delta,
      });
    } else if (r.start < delStart && r.end <= delEnd) {
      if (delStart > r.start) {
        aligned.push({ ...r, end: delStart });
      }
    } else if (r.start >= delStart && r.end > delEnd) {
      const newStart = delStart + insLen;
      const newEnd = r.end + delta;
      if (newEnd > newStart) {
        aligned.push({ ...r, start: newStart, end: newEnd });
      }
    }
  }

  return normalizeTextBoxRuns(
    aligned,
    newText.length,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
}

/**
 * Splits `text` into contiguous styled segments covering `[0..text.length]`.
 */
export function buildTextBoxStyledSegments(
  text: string,
  runs: ReadonlyArray<TextBoxFormatRun>,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): StyledTextSegment[] {
  if (text.length === 0) return [];
  const normDefaultColor = resolveColor(defaultColor, TEXTBOX_DEFAULT_COLOR);
  const normDefaultFont = isValidTextBoxFontFamily(defaultFont)
    ? defaultFont
    : DEFAULT_TEXTBOX_FONT_FAMILY;
  const normDefaultSize = clampWorldFontSize(defaultFontSize);
  const normDefaultStyle = isValidTextBoxTextStyle(defaultTextStyle)
    ? defaultTextStyle
    : DEFAULT_TEXTBOX_TEXT_STYLE;

  const normRuns = normalizeTextBoxRuns(
    runs,
    text.length,
    normDefaultColor,
    normDefaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    normDefaultSize,
    normDefaultStyle,
    defaultStrike
  );

  const segments: StyledTextSegment[] = [];
  let cursor = 0;

  for (const r of normRuns) {
    if (r.start > cursor) {
      segments.push({
        start: cursor,
        end: r.start,
        text: text.slice(cursor, r.start),
        color: normDefaultColor,
        fontFamily: normDefaultFont,
        bold: defaultBold,
        italic: defaultItalic,
        underline: defaultUnderline,
        strike: defaultStrike,
        fontSize: normDefaultSize,
        textStyle: normDefaultStyle,
        isDefaultColor: true,
        isDefaultFont: true,
        isDefaultBold: true,
        isDefaultItalic: true,
        isDefaultUnderline: true,
        isDefaultStrike: true,
        isDefaultFontSize: true,
        isDefaultTextStyle: true,
      });
    }
    const segColor = r.color ?? normDefaultColor;
    const segFont = r.fontFamily ?? normDefaultFont;
    const segBold = r.bold ?? defaultBold;
    const segItalic = r.italic ?? defaultItalic;
    const segUnderline = r.underline ?? defaultUnderline;
    const segStrike = r.strike ?? defaultStrike;
    const segSize = r.fontSize ?? normDefaultSize;
    const segStyle = r.textStyle ?? normDefaultStyle;
    segments.push({
      start: r.start,
      end: r.end,
      text: text.slice(r.start, r.end),
      color: segColor,
      fontFamily: segFont,
      bold: segBold,
      italic: segItalic,
      underline: segUnderline,
      strike: segStrike,
      fontSize: segSize,
      textStyle: segStyle,
      isDefaultColor: segColor === normDefaultColor,
      isDefaultFont: segFont === normDefaultFont,
      isDefaultBold: segBold === defaultBold,
      isDefaultItalic: segItalic === defaultItalic,
      isDefaultUnderline: segUnderline === defaultUnderline,
      isDefaultStrike: segStrike === defaultStrike,
      isDefaultFontSize: fontSizesMatch(segSize, normDefaultSize),
      isDefaultTextStyle: segStyle === normDefaultStyle,
    });
    cursor = r.end;
  }

  if (cursor < text.length) {
    segments.push({
      start: cursor,
      end: text.length,
      text: text.slice(cursor),
      color: normDefaultColor,
      fontFamily: normDefaultFont,
      bold: defaultBold,
      italic: defaultItalic,
      underline: defaultUnderline,
      strike: defaultStrike,
      fontSize: normDefaultSize,
      textStyle: normDefaultStyle,
      isDefaultColor: true,
      isDefaultFont: true,
      isDefaultBold: true,
      isDefaultItalic: true,
      isDefaultUnderline: true,
      isDefaultStrike: true,
      isDefaultFontSize: true,
      isDefaultTextStyle: true,
    });
  }

  return segments;
}

export function getTextBoxSelectionStyleState(
  runs: ReadonlyArray<TextBoxFormatRun>,
  selStart: number,
  selEnd: number,
  textLength: number,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false
): TextBoxSelectionStyleState {
  const normDefaultColor = resolveColor(defaultColor, TEXTBOX_DEFAULT_COLOR);
  const normDefaultFont = isValidTextBoxFontFamily(defaultFont)
    ? defaultFont
    : DEFAULT_TEXTBOX_FONT_FAMILY;
  const normDefaultSize = clampWorldFontSize(defaultFontSize);
  const normDefaultStyle = isValidTextBoxTextStyle(defaultTextStyle)
    ? defaultTextStyle
    : DEFAULT_TEXTBOX_TEXT_STYLE;

  const normRuns = normalizeTextBoxRuns(
    runs,
    textLength,
    normDefaultColor,
    normDefaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    normDefaultSize,
    normDefaultStyle,
    defaultStrike
  );

  const s = Math.max(0, Math.min(textLength, Math.floor(selStart)));
  const e = Math.max(0, Math.min(textLength, Math.floor(selEnd)));

  if (e <= s) {
    const anyColors = new Set<string>([normDefaultColor]);
    const anyFonts = new Set<TextBoxFontFamily>([normDefaultFont]);
    const anyBolds = new Set<boolean>([defaultBold]);
    const anyItalics = new Set<boolean>([defaultItalic]);
    const anyUnderlines = new Set<boolean>([defaultUnderline]);
    const anyStrikes = new Set<boolean>([defaultStrike]);
    const anySizes = new Set<number>([normDefaultSize]);
    const anyStyles = new Set<TextBoxTextStyle>([normDefaultStyle]);
    for (const r of normRuns) {
      if (r.color !== undefined) anyColors.add(r.color);
      if (r.fontFamily !== undefined) anyFonts.add(r.fontFamily);
      if (r.bold !== undefined) anyBolds.add(r.bold);
      if (r.italic !== undefined) anyItalics.add(r.italic);
      if (r.underline !== undefined) anyUnderlines.add(r.underline);
      if (r.strike !== undefined) anyStrikes.add(r.strike);
      if (r.fontSize !== undefined) anySizes.add(r.fontSize);
      if (r.textStyle !== undefined) anyStyles.add(r.textStyle);
    }
    return {
      color: anyColors.size === 1 ? normDefaultColor : null,
      isColorMixed: anyColors.size > 1,
      fontFamily: anyFonts.size === 1 ? normDefaultFont : null,
      isFontMixed: anyFonts.size > 1,
      bold: anyBolds.size === 1 ? defaultBold : null,
      isBoldMixed: anyBolds.size > 1,
      italic: anyItalics.size === 1 ? defaultItalic : null,
      isItalicMixed: anyItalics.size > 1,
      underline: anyUnderlines.size === 1 ? defaultUnderline : null,
      isUnderlineMixed: anyUnderlines.size > 1,
      strike: anyStrikes.size === 1 ? defaultStrike : null,
      isStrikeMixed: anyStrikes.size > 1,
      fontSize: anySizes.size === 1 ? normDefaultSize : null,
      isFontSizeMixed: anySizes.size > 1,
      textStyle: anyStyles.size === 1 ? normDefaultStyle : null,
      isTextStyleMixed: anyStyles.size > 1,
      hasCustomFormatting:
        normRuns.length > 0 ||
        normDefaultColor !== TEXTBOX_DEFAULT_COLOR ||
        normDefaultFont !== DEFAULT_TEXTBOX_FONT_FAMILY ||
        defaultBold ||
        defaultItalic ||
        defaultUnderline ||
        defaultStrike ||
        !fontSizesMatch(normDefaultSize, TEXTBOX_DEFAULT_FONT_SIZE) ||
        normDefaultStyle !== DEFAULT_TEXTBOX_TEXT_STYLE,
    };
  }

  const colors = new Set<string>();
  const fonts = new Set<TextBoxFontFamily>();
  const bolds = new Set<boolean>();
  const italics = new Set<boolean>();
  const underlines = new Set<boolean>();
  const strikes = new Set<boolean>();
  const sizes = new Set<number>();
  const styles = new Set<TextBoxTextStyle>();
  let cursor = s;
  let hasRangeOverrides = false;

  for (const r of normRuns) {
    if (r.end <= s) continue;
    if (r.start >= e) break;

    if (r.start > cursor) {
      colors.add(normDefaultColor);
      fonts.add(normDefaultFont);
      bolds.add(defaultBold);
      italics.add(defaultItalic);
      underlines.add(defaultUnderline);
      strikes.add(defaultStrike);
      sizes.add(normDefaultSize);
      styles.add(normDefaultStyle);
    }
    colors.add(r.color ?? normDefaultColor);
    fonts.add(r.fontFamily ?? normDefaultFont);
    bolds.add(r.bold ?? defaultBold);
    italics.add(r.italic ?? defaultItalic);
    underlines.add(r.underline ?? defaultUnderline);
    strikes.add(r.strike ?? defaultStrike);
    sizes.add(r.fontSize ?? normDefaultSize);
    styles.add(r.textStyle ?? normDefaultStyle);
    if (
      r.color !== undefined ||
      r.fontFamily !== undefined ||
      r.bold !== undefined ||
      r.italic !== undefined ||
      r.underline !== undefined ||
      r.strike !== undefined ||
      r.fontSize !== undefined ||
      r.textStyle !== undefined
    ) {
      hasRangeOverrides = true;
    }
    cursor = Math.max(cursor, Math.min(e, r.end));
  }

  if (cursor < e) {
    colors.add(normDefaultColor);
    fonts.add(normDefaultFont);
    bolds.add(defaultBold);
    italics.add(defaultItalic);
    underlines.add(defaultUnderline);
    strikes.add(defaultStrike);
    sizes.add(normDefaultSize);
    styles.add(normDefaultStyle);
  }

  const colorList = Array.from(colors);
  const fontList = Array.from(fonts);
  const boldList = Array.from(bolds);
  const italicList = Array.from(italics);
  const underlineList = Array.from(underlines);
  const strikeList = Array.from(strikes);
  const sizeList = Array.from(sizes);
  const styleList = Array.from(styles);
  return {
    color: colorList.length === 1 ? colorList[0] : null,
    isColorMixed: colorList.length > 1,
    fontFamily: fontList.length === 1 ? fontList[0] : null,
    isFontMixed: fontList.length > 1,
    bold: boldList.length === 1 ? boldList[0] : null,
    isBoldMixed: boldList.length > 1,
    italic: italicList.length === 1 ? italicList[0] : null,
    isItalicMixed: italicList.length > 1,
    underline: underlineList.length === 1 ? underlineList[0] : null,
    isUnderlineMixed: underlineList.length > 1,
    strike: strikeList.length === 1 ? strikeList[0] : null,
    isStrikeMixed: strikeList.length > 1,
    fontSize: sizeList.length === 1 ? sizeList[0] : null,
    isFontSizeMixed: sizeList.length > 1,
    textStyle: styleList.length === 1 ? styleList[0] : null,
    isTextStyleMixed: styleList.length > 1,
    hasCustomFormatting: hasRangeOverrides,
  };
}
