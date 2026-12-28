import { create } from 'zustand';
import {
  APP_THEME_STORAGE_KEY,
  type AppTheme,
  DEFAULT_APP_THEME,
  applyThemeToDocument,
  sanitizeAppTheme,
} from '../types/theme';

function loadInitialTheme(): AppTheme {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return DEFAULT_APP_THEME;
    }
    return sanitizeAppTheme(window.localStorage.getItem(APP_THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_APP_THEME;
  }
}

function saveThemeToStorage(theme: AppTheme): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(APP_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

interface ThemeStoreState {
  theme: AppTheme;
  setTheme: (theme: AppTheme) => void;
  toggleTheme: () => void;
  hydrateTheme: () => void;
}

const initialTheme = loadInitialTheme();
applyThemeToDocument(initialTheme);

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  theme: initialTheme,

  setTheme: (theme) => {
    const next = sanitizeAppTheme(theme);
    saveThemeToStorage(next);
    applyThemeToDocument(next);
    if (get().theme !== next) {
      set({ theme: next });
    }
  },

  toggleTheme: () => {
    const next: AppTheme = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },

  hydrateTheme: () => {
    const loaded = loadInitialTheme();
    applyThemeToDocument(loaded);
    set({ theme: loaded });
  },
}));
