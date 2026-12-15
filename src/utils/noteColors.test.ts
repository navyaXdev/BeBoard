import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTE_PALETTE } from '../types/note';
import {
  DEFAULT_TEXT_COLOR,
  MAX_RECENT_COLORS,
  RECENT_COLORS_STORAGE_KEY,
  addRecentColor,
  getContrastRatio,
  loadRecentColors,
  normalizeHexColor,
  sanitizeNoteTextColor,
} from './noteColors';

function installMockStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const mockLocalStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('window', { localStorage: mockLocalStorage });
  return store;
}

describe('noteColors utilities', () => {
  beforeEach(() => {
    installMockStorage();
  });

  it('validates and normalizes #RGB, #RRGGBB, missing #, and spaces to uppercase #RRGGBB', () => {
    expect(normalizeHexColor('#abc')).toBe('#AABBCC');
    expect(normalizeHexColor('abc')).toBe('#AABBCC');
    expect(normalizeHexColor('  ff0000  ')).toBe('#FF0000');
    expect(normalizeHexColor('#1f4e9c')).toBe('#1F4E9C');

    expect(normalizeHexColor('')).toBeNull();
    expect(normalizeHexColor('   ')).toBeNull();
    expect(normalizeHexColor('#12')).toBeNull();
    expect(normalizeHexColor('#12345')).toBeNull();
    expect(normalizeHexColor('#GGGGGG')).toBeNull();
    expect(normalizeHexColor('huge')).toBeNull();
  });

  it('migrates legacy textColor names, keeps valid HEX, and falls back to #2B2118', () => {
    expect(sanitizeNoteTextColor('dark')).toBe('#2B2118');
    expect(sanitizeNoteTextColor('blue')).toBe('#1F4E9C');
    expect(sanitizeNoteTextColor('red')).toBe('#B3261E');
    expect(sanitizeNoteTextColor('black')).toBe('#111111');
    expect(sanitizeNoteTextColor(' #3a7d44 ')).toBe('#3A7D44');
    expect(sanitizeNoteTextColor('f0a')).toBe('#FF00AA');

    expect(sanitizeNoteTextColor(undefined)).toBe(DEFAULT_TEXT_COLOR);
    expect(sanitizeNoteTextColor(null)).toBe(DEFAULT_TEXT_COLOR);
    expect(sanitizeNoteTextColor('not-a-color')).toBe(DEFAULT_TEXT_COLOR);
  });

  it('computes WCAG contrast ratios accurately against real note paper colours', () => {
    expect(getContrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    expect(getContrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);

    // White on yellow (#F4DF7D) or white (#F3EFE4) has < 3:1 contrast
    expect(getContrastRatio('#FFFFFF', NOTE_PALETTE.yellow.paper)).toBeLessThan(3);
    expect(getContrastRatio('#FFFFFF', NOTE_PALETTE.white.paper)).toBeLessThan(3);

    // Dark ink (#2B2118) has strong readable contrast (>= 3:1) on every note paper colour
    for (const key of Object.keys(NOTE_PALETTE) as Array<keyof typeof NOTE_PALETTE>) {
      expect(getContrastRatio('#2B2118', NOTE_PALETTE[key].paper)).toBeGreaterThanOrEqual(3);
    }
  });

  it('manages up to 8 unique recent custom colours in localStorage without presets or errors', () => {
    expect(loadRecentColors()).toEqual([]);

    installMockStorage({ [RECENT_COLORS_STORAGE_KEY]: '{broken-json' });
    expect(loadRecentColors()).toEqual([]);

    installMockStorage({
      [RECENT_COLORS_STORAGE_KEY]: JSON.stringify([
        '#123456',
        '#123456', // duplicate
        '#2B2118', // preset (excluded)
        'invalid',
        '#abcdef',
      ]),
    });
    expect(loadRecentColors()).toEqual(['#123456', '#ABCDEF']);

    let list: string[] = [];
    for (let i = 1; i <= 10; i++) {
      const hex = `#${i.toString(16).padStart(2, '0')}4080`;
      list = addRecentColor(list, hex);
    }
    expect(list).toHaveLength(MAX_RECENT_COLORS);
    expect(list[0]).toBe('#0A4080'); // newest first

    // Re-adding an existing colour moves it to front without duplicating
    const moved = addRecentColor(list, '#054080');
    expect(moved).toHaveLength(MAX_RECENT_COLORS);
    expect(moved[0]).toBe('#054080');
    expect(moved.filter((c) => c === '#054080')).toHaveLength(1);

    // Preset colours are never added to "My colours"
    expect(addRecentColor(moved, '#FFFFFF')).toEqual(moved);
  });
});
