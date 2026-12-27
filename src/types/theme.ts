export type AppTheme = 'light' | 'dark';

export const DEFAULT_APP_THEME: AppTheme = 'light';
export const APP_THEME_STORAGE_KEY = 'beboard.theme.v1';

export interface AppThemeOption {
  id: AppTheme;
  label: string;
  subtitle: string;
}

export const APP_THEME_OPTIONS: AppThemeOption[] = [
  {
    id: 'light',
    label: 'Light Theme',
    subtitle: 'Aged manila paper',
  },
  {
    id: 'dark',
    label: 'Dark Theme',
    subtitle: 'Dark graphite desk',
  },
];

export function sanitizeAppTheme(value: unknown): AppTheme {
  return value === 'dark' ? 'dark' : DEFAULT_APP_THEME;
}

export function applyThemeToDocument(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
}
