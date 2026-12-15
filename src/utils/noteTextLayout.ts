import {
  NOTE_SIZE_DIMENSIONS,
  type NoteFontFamily,
  type NoteSize,
  type NoteTextSize,
} from '../types/note';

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

export function wrapTextToLines(
  text: string,
  maxWidth: number,
  fontPx: number,
  measureWidth: WidthMeasurer
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let currentLine = '';

    for (const token of words) {
      const candidate = currentLine + token;
      if (measureWidth(candidate, fontPx) <= maxWidth) {
        currentLine = candidate;
      } else if (measureWidth(token, fontPx) > maxWidth) {
        if (currentLine.trim().length > 0) {
          lines.push(currentLine.trimEnd());
          currentLine = '';
        }
        for (const ch of token) {
          if (measureWidth(currentLine + ch, fontPx) <= maxWidth) {
            currentLine += ch;
          } else {
            lines.push(currentLine);
            currentLine = ch;
          }
        }
      } else {
        if (currentLine.trim().length > 0) {
          lines.push(currentLine.trimEnd());
        }
        currentLine = token.trimStart();
      }
    }

    if (currentLine.length > 0) {
      lines.push(currentLine.trimEnd());
    }
  }

  return lines;
}

export interface NoteTextLayoutResult {
  fontSizePx: number;
  targetSizePx: number;
  lines: string[];
  reduced: boolean;
}

/**
 * Computes word-wrapped lines and font size on the 512x512 note canvas,
 * maintaining consistent physical world text size across Small/Medium/Large notes.
 * Fixed sizes (S, M, L, XL) shrink only if text overflows and flag `reduced = true`.
 */
export function computeNoteTextLayout(params: {
  text: string;
  textSize: NoteTextSize;
  noteSize: NoteSize;
  fontFamily: NoteFontFamily;
  measureWidth?: WidthMeasurer;
}): NoteTextLayoutResult {
  const { text, textSize, noteSize, fontFamily, measureWidth = defaultApproximateWidth } = params;

  const noteWidth = NOTE_SIZE_DIMENSIONS[noteSize]?.width ?? NOTE_SIZE_DIMENSIONS.medium.width;
  const physicalScale = NOTE_SIZE_DIMENSIONS.medium.width / noteWidth;

  const padX = Math.round(34 * Math.min(1.2, Math.max(0.8, physicalScale)));
  const topY = Math.round(90 * Math.min(1.15, Math.max(0.85, physicalScale)));
  const bottomY = NOTE_CANVAS_SIZE - Math.round(42 * Math.min(1.15, Math.max(0.85, physicalScale)));
  const maxWidth = NOTE_CANVAS_SIZE - padX * 2;
  const maxHeight = bottomY - topY;

  // Monospace & Marker glyphs are slightly wider; keep base target proportionate
  const familyFactor =
    fontFamily === 'permanent-marker' || fontFamily === 'ibm-plex-mono' ? 0.86 : 1.0;

  const targetSizePx =
    textSize === 'auto'
      ? Math.round(AUTO_MAX_FONT_PX * physicalScale * familyFactor)
      : Math.max(
          MIN_FONT_PX,
          Math.round(BASE_FIXED_FONT_PX[textSize] * physicalScale * familyFactor)
        );

  if (text.trim().length === 0) {
    return {
      fontSizePx: targetSizePx,
      targetSizePx,
      lines: [],
      reduced: false,
    };
  }

  const minAllowed = Math.max(12, Math.round(MIN_FONT_PX * Math.min(1, physicalScale)));
  const lineHeightFactor = 1.18;

  for (let fontSize = targetSizePx; fontSize >= minAllowed; fontSize -= 2) {
    const lines = wrapTextToLines(text, maxWidth, fontSize, measureWidth);
    const totalH = lines.length * fontSize * lineHeightFactor;
    if (totalH <= maxHeight) {
      return {
        fontSizePx: fontSize,
        targetSizePx,
        lines,
        reduced: textSize !== 'auto' && fontSize < targetSizePx,
      };
    }
  }

  const fallbackLines = wrapTextToLines(text, maxWidth, minAllowed, measureWidth);
  const maxLines = Math.max(1, Math.floor(maxHeight / (minAllowed * lineHeightFactor)));
  return {
    fontSizePx: minAllowed,
    targetSizePx,
    lines: fallbackLines.slice(0, maxLines),
    reduced: textSize !== 'auto',
  };
}
