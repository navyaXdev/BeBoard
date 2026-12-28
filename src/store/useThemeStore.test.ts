import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error Node built-ins are available in Vitest runtime without @types/node
import fs from 'node:fs';
// @ts-expect-error Node built-ins are available in Vitest runtime without @types/node
import path from 'node:path';
import sizePanelSource from '../components/ui/SizePanel.tsx?raw';
import toolbarSource from '../components/ui/Toolbar.tsx?raw';
import {
  APP_THEME_STORAGE_KEY,
  DEFAULT_APP_THEME,
  sanitizeAppTheme,
} from '../types/theme';
import { DEFAULT_BOUNDS } from '../types/board';
import { useBoardStore } from './useBoardStore';
import { useNotesStore } from './useNotesStore';
import { useShapesStore } from './useShapesStore';
import { useThemeStore } from './useThemeStore';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('UI Theme System (Light / Dark)', () => {
  beforeEach(() => {
    const mem = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: mem });
    useThemeStore.setState({ theme: DEFAULT_APP_THEME });
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      showGrid: true,
      boardType: 'chalkboard',
    });
    useNotesStore.getState().applyNotesBatch([]);
    useShapesStore.getState().applyShapesBatch([]);
  });

  it('defaults to light theme and safely falls back on invalid stored values', () => {
    expect(DEFAULT_APP_THEME).toBe('light');
    expect(sanitizeAppTheme('light')).toBe('light');
    expect(sanitizeAppTheme('dark')).toBe('dark');
    expect(sanitizeAppTheme(null)).toBe('light');
    expect(sanitizeAppTheme(undefined)).toBe('light');
    expect(sanitizeAppTheme('solarized')).toBe('light');

    window.localStorage.setItem(APP_THEME_STORAGE_KEY, 'invalid-theme');
    useThemeStore.getState().hydrateTheme();
    expect(useThemeStore.getState().theme).toBe('light');
  });

  it('switches themes, toggles cleanly, and persists across reload', () => {
    useThemeStore.getState().setTheme('dark');
    expect(useThemeStore.getState().theme).toBe('dark');
    expect(window.localStorage.getItem(APP_THEME_STORAGE_KEY)).toBe('dark');

    // Simulate reload
    useThemeStore.setState({ theme: 'light' });
    useThemeStore.getState().hydrateTheme();
    expect(useThemeStore.getState().theme).toBe('dark');

    useThemeStore.getState().toggleTheme();
    expect(useThemeStore.getState().theme).toBe('light');
    expect(window.localStorage.getItem(APP_THEME_STORAGE_KEY)).toBe('light');
  });

  it('remains completely independent of board surface type across all 4 combinations and preserves content', () => {
    const n1 = useNotesStore.getState().createNoteAt(-2, 0, DEFAULT_BOUNDS);
    useNotesStore.getState().finishEditing(n1, 'Theme test note');
    const s1 = useShapesStore.getState().createBuiltInShape('circle', 2, 0, DEFAULT_BOUNDS)!;

    // 1. Chalkboard + Light
    useBoardStore.getState().setBoardType('chalkboard');
    useThemeStore.getState().setTheme('light');
    expect(useBoardStore.getState().boardType).toBe('chalkboard');
    expect(useThemeStore.getState().theme).toBe('light');

    // 2. Chalkboard + Dark
    useThemeStore.getState().setTheme('dark');
    expect(useBoardStore.getState().boardType).toBe('chalkboard');
    expect(useThemeStore.getState().theme).toBe('dark');

    // 3. Whiteboard + Dark
    useBoardStore.getState().setBoardType('whiteboard');
    expect(useBoardStore.getState().boardType).toBe('whiteboard');
    expect(useThemeStore.getState().theme).toBe('dark');

    // 4. Whiteboard + Light
    useThemeStore.getState().setTheme('light');
    expect(useBoardStore.getState().boardType).toBe('whiteboard');
    expect(useThemeStore.getState().theme).toBe('light');

    // Board content preserved untouched
    expect(useNotesStore.getState().notes.map((n) => n.id)).toEqual([n1]);
    expect(useShapesStore.getState().shapes.map((s) => s.id)).toEqual([s1.id]);
  });

  it('defines matching semantic theme tokens for both light and dark modes in index.css', () => {
    const css = fs.readFileSync(path.resolve('src/index.css'), 'utf8');
    expect(css).toContain('[data-theme="light"]');
    expect(css).toContain('[data-theme="dark"]');

    const requiredTokens = [
      '--hud-paper:',
      '--hud-paper-top:',
      '--hud-paper-bottom:',
      '--hud-paper-border:',
      '--hud-paper-stitch:',
      '--hud-ink:',
      '--hud-ink-soft:',
      '--hud-ink-disabled:',
      '--hud-key-bg:',
      '--hud-key-hover:',
      '--hud-input-bg:',
      '--hud-surface-recessed:',
      '--hud-active-bg:',
      '--hud-active-fg:',
      '--hud-focus-ring:',
      '--hud-red:',
      '--hud-red-fg:',
      '--hud-overlay-backdrop:',
      '--hud-shadow-sheet:',
      '--hud-scrollbar-thumb:',
    ];
    for (const token of requiredTokens) {
      const count = css.split(token).length - 1;
      expect(count).toBeGreaterThanOrEqual(2);
    }
  });

  it('exposes an accessible Light/Dark selector in SizePanel without duplicating it in Toolbar', () => {
    expect(sizePanelSource).toContain('data-beboard-theme-option={option.id}');
    expect(sizePanelSource).toContain('aria-pressed={isSelected}');
    expect(sizePanelSource).toContain('setTheme(option.id)');
    expect(toolbarSource).not.toContain('data-beboard-theme-option');
  });
});
