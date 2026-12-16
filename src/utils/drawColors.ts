import {
  BOARD_SURFACE_HEX,
  DRAWING_COLORS,
  DRAW_RECENT_COLORS_STORAGE_KEY,
  type TextBoxBgStyle,
} from '../types/drawing';
import { getContrastRatio, normalizeHexColor } from './noteColors';
import {
  TEXTBOX_HIGHLIGHT_FILL_ALPHA,
  TEXTBOX_HIGHLIGHT_HEX,
  TEXTBOX_PAPER_BG_HEX,
} from './textBoxTextures';

export const MAX_DRAW_RECENT_COLORS = 8;
export const MIN_BOARD_CONTRAST_AA = 4.5;
export const MIN_VISIBLE_CONTRAST = 3.0;
export const TEXTBOX_DARK_INK_HEX = '#2B2118';
export const TEXTBOX_CHALK_WHITE_HEX = '#F2F0E6';

export const TEXTBOX_SWATCH_COLORS: ReadonlyArray<{
  id: string;
  hex: string;
  label: string;
}> = [
  { id: 'dark-ink', hex: TEXTBOX_DARK_INK_HEX, label: 'Dark Ink' },
  ...DRAWING_COLORS,
];

function parseRgb(hex: string): [number, number, number] | null {
  const norm = normalizeHexColor(hex);
  if (!norm) return null;
  const intVal = Number.parseInt(norm.slice(1), 16);
  return [(intVal >> 16) & 255, (intVal >> 8) & 255, intVal & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

/**
 * Alpha-composites `fgHex` at `alpha` (0..1) over `bgHex`, returning #RRGGBB.
 */
export function blendHexOverBackground(
  fgHex: string,
  bgHex: string,
  alpha: number
): string {
  const fg = parseRgb(fgHex);
  const bg = parseRgb(bgHex);
  if (!fg || !bg) return normalizeHexColor(bgHex) ?? BOARD_SURFACE_HEX;
  const a = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  return rgbToHex(
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a)
  );
}

/**
 * Computes the real effective backdrop hex for a sticky/direct TextBox given its
 * `bgStyle` and overall `opacity` (blended against `BOARD_SURFACE_HEX` when `< 1`).
 */
export function getEffectiveTextBoxBackdropHex(
  bgStyle: TextBoxBgStyle,
  boxOpacity = 1
): string {
  const op = Math.max(0.1, Math.min(1, Number.isFinite(boxOpacity) ? boxOpacity : 1));
  if (bgStyle === 'paper') {
    return op >= 0.999
      ? TEXTBOX_PAPER_BG_HEX
      : blendHexOverBackground(TEXTBOX_PAPER_BG_HEX, BOARD_SURFACE_HEX, op);
  }
  if (bgStyle === 'highlight') {
    return blendHexOverBackground(
      TEXTBOX_HIGHLIGHT_HEX,
      BOARD_SURFACE_HEX,
      TEXTBOX_HIGHLIGHT_FILL_ALPHA * op
    );
  }
  return BOARD_SURFACE_HEX;
}

export function getTextContrastAssessment(params: {
  textColor: string;
  bgStyle: TextBoxBgStyle;
  opacity?: number;
}): {
  ratio: number;
  backdropHex: string;
  bgLabel: string;
  isLowContrast: boolean;
  isNearlyInvisible: boolean;
  warningText: string | null;
} {
  const op = Math.max(
    0.1,
    Math.min(1, Number.isFinite(params.opacity ?? 1) ? (params.opacity ?? 1) : 1)
  );
  const backdropHex = getEffectiveTextBoxBackdropHex(params.bgStyle, op);
  const normText = normalizeHexColor(params.textColor) ?? TEXTBOX_CHALK_WHITE_HEX;
  const effectiveFg =
    op >= 0.999
      ? normText
      : blendHexOverBackground(normText, BOARD_SURFACE_HEX, op);

  const ratio = getContrastRatio(effectiveFg, backdropHex);
  const isLowContrast = ratio < MIN_BOARD_CONTRAST_AA;
  const isNearlyInvisible = ratio < MIN_VISIBLE_CONTRAST;
  const bgLabel =
    params.bgStyle === 'paper'
      ? 'paper'
      : params.bgStyle === 'highlight'
        ? 'highlight'
        : 'board';

  const warningText = isLowContrast
    ? `Low contrast on ${bgLabel}: ${ratio.toFixed(1)}:1${isNearlyInvisible ? ' (nearly invisible)' : ''}`
    : null;

  return {
    ratio,
    backdropHex,
    bgLabel,
    isLowContrast,
    isNearlyInvisible,
    warningText,
  };
}

/**
 * Picks the highest-contrast standard ink (#2B2118 dark ink vs #F2F0E6 chalk white)
 * on the resolved effective backdrop.
 */
export function getReadableTextInkForBackdrop(
  bgStyle: TextBoxBgStyle,
  boxOpacity = 1
): string {
  const backdrop = getEffectiveTextBoxBackdropHex(bgStyle, boxOpacity);
  const darkRatio = getContrastRatio(TEXTBOX_DARK_INK_HEX, backdrop);
  const lightRatio = getContrastRatio(TEXTBOX_CHALK_WHITE_HEX, backdrop);
  return darkRatio >= lightRatio ? TEXTBOX_DARK_INK_HEX : TEXTBOX_CHALK_WHITE_HEX;
}

export function getDefaultTextColorForBgStyle(
  bgStyle: TextBoxBgStyle,
  boxOpacity = 1
): string {
  if (bgStyle === 'transparent') return TEXTBOX_CHALK_WHITE_HEX;
  return getReadableTextInkForBackdrop(bgStyle, boxOpacity);
}

export function isDrawPaletteColor(hex: string): boolean {
  const norm = normalizeHexColor(hex);
  if (!norm) return false;
  return DRAWING_COLORS.some((c) => c.hex.toUpperCase() === norm);
}

export function isTextBoxPaletteColor(hex: string): boolean {
  const norm = normalizeHexColor(hex);
  if (!norm) return false;
  return TEXTBOX_SWATCH_COLORS.some((c) => c.hex.toUpperCase() === norm);
}

export function getDrawBoardContrast(
  hex: string,
  backdropHex: string = BOARD_SURFACE_HEX,
  foregroundOpacity = 1
): number {
  const norm = normalizeHexColor(hex);
  if (!norm) return 1;
  const op = Math.max(0.1, Math.min(1, Number.isFinite(foregroundOpacity) ? foregroundOpacity : 1));
  const fg = op >= 0.999 ? norm : blendHexOverBackground(norm, backdropHex, op);
  return getContrastRatio(fg, backdropHex);
}

/**
 * Loads up to 8 recent custom drawing colours from `beboard.drawcolors.v1`
 * (strictly isolated from sticky notes' `beboard.colors.v1`).
 */
export function loadDrawRecentColors(): string[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(DRAW_RECENT_COLORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const deduped: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const norm = normalizeHexColor(item);
      if (!norm || isDrawPaletteColor(norm) || deduped.includes(norm)) continue;
      deduped.push(norm);
      if (deduped.length >= MAX_DRAW_RECENT_COLORS) break;
    }
    return deduped;
  } catch {
    return [];
  }
}

export function saveDrawRecentColors(colors: ReadonlyArray<string>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      DRAW_RECENT_COLORS_STORAGE_KEY,
      JSON.stringify(colors)
    );
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

export function addDrawRecentColor(
  existing: ReadonlyArray<string>,
  candidate: string
): string[] {
  const norm = normalizeHexColor(candidate);
  if (!norm || isDrawPaletteColor(norm)) return existing.slice();
  return [norm, ...existing.filter((c) => c !== norm)].slice(
    0,
    MAX_DRAW_RECENT_COLORS
  );
}
