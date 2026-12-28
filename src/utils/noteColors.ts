import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from './workspaceStorage';

export const RECENT_COLORS_STORAGE_KEY = 'beboard.colors.v1';
export const MAX_RECENT_COLORS = 8;
export const DEFAULT_TEXT_COLOR = '#2B2118';

export interface TextColorPreset {
  id: string;
  label: string;
  hex: string;
}

export const NOTE_TEXT_COLOR_PRESETS: TextColorPreset[] = [
  { id: 'dark', label: 'Dark ink', hex: '#2B2118' },
  { id: 'blue', label: 'Blue', hex: '#1F4E9C' },
  { id: 'red', label: 'Red', hex: '#B3261E' },
  { id: 'black', label: 'Black', hex: '#111111' },
  { id: 'green', label: 'Green', hex: '#1F6B43' },
  { id: 'purple', label: 'Purple', hex: '#6B2D8B' },
  { id: 'orange', label: 'Orange', hex: '#C25912' },
  { id: 'white', label: 'White', hex: '#FFFFFF' },
];

export const LEGACY_TEXT_COLOR_MAP: Record<string, string> = {
  dark: '#2B2118',
  blue: '#1F4E9C',
  red: '#B3261E',
  black: '#111111',
};

/**
 * Validates and normalizes #RGB, RGB, #RRGGBB, or RRGGBB to uppercase #RRGGBB.
 * Returns null if the input is not a valid hex color.
 */
export function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;

  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    const expanded = raw
      .split('')
      .map((ch) => ch + ch)
      .join('')
      .toUpperCase();
    return `#${expanded}`;
  }

  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toUpperCase()}`;
  }

  return null;
}

export function isPresetTextColor(hex: string): boolean {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return false;
  return NOTE_TEXT_COLOR_PRESETS.some((p) => p.hex === normalized);
}

/**
 * Migrates legacy named text colours or normalizes a stored HEX string.
 * Any missing or invalid value falls back safely to #2B2118.
 */
export function sanitizeNoteTextColor(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_TEXT_COLOR;
  const trimmed = value.trim();
  const legacy = LEGACY_TEXT_COLOR_MAP[trimmed.toLowerCase()];
  if (legacy) return legacy;
  return normalizeHexColor(trimmed) ?? DEFAULT_TEXT_COLOR;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  const intVal = Number.parseInt(normalized.slice(1), 16);
  return [(intVal >> 16) & 255, (intVal >> 8) & 255, intVal & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Computes the WCAG 2.1 contrast ratio between two hex colours (range 1..21).
 */
export function getContrastRatio(hexA: string, hexB: string): number {
  const rgbA = hexToRgb(hexA);
  const rgbB = hexToRgb(hexB);
  if (!rgbA || !rgbB) return 1;

  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function loadRecentColors(): string[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = readCaseStorageItem(RECENT_COLORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const deduped: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const norm = normalizeHexColor(item);
      if (!norm || isPresetTextColor(norm) || deduped.includes(norm)) continue;
      deduped.push(norm);
      if (deduped.length >= MAX_RECENT_COLORS) break;
    }
    return deduped;
  } catch {
    return [];
  }
}

export function saveRecentColors(colors: string[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    writeCaseStorageItem(RECENT_COLORS_STORAGE_KEY, JSON.stringify(colors));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

/**
 * Prepends a custom HEX colour to the recent-colours list (max 8, no duplicates, presets excluded).
 */
export function addRecentColor(existing: string[], candidate: string): string[] {
  const norm = normalizeHexColor(candidate);
  if (!norm || isPresetTextColor(norm)) return existing;
  return [norm, ...existing.filter((c) => c !== norm)].slice(0, MAX_RECENT_COLORS);
}
