import {
  BOARD_SURFACE_HEX,
  DRAWING_COLORS,
  DRAW_RECENT_COLORS_STORAGE_KEY,
} from '../types/drawing';
import { getContrastRatio, normalizeHexColor } from './noteColors';

export const MAX_DRAW_RECENT_COLORS = 8;
export const MIN_BOARD_CONTRAST_AA = 4.5;

export function isDrawPaletteColor(hex: string): boolean {
  const norm = normalizeHexColor(hex);
  if (!norm) return false;
  return DRAWING_COLORS.some((c) => c.hex.toUpperCase() === norm);
}

export function getDrawBoardContrast(hex: string): number {
  const norm = normalizeHexColor(hex);
  if (!norm) return 1;
  return getContrastRatio(norm, BOARD_SURFACE_HEX);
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
