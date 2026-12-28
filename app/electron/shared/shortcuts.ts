export interface ShortcutDefinition {
  id: string;
  accelerator: string;
  label: string;
  scope: 'app' | 'canvas' | 'menu';
  /**
   * When false, the accelerator label is displayed in the Electron menu
   * while actual key handling stays in the renderer (preventing double-firing
   * or overriding text-input shortcuts).
   */
  registerInMenu: boolean;
}

/**
 * Canonical catalog of BeBoard Desktop menu shortcuts.
 * Checked by unit tests to prevent duplicate or conflicting accelerators.
 */
export const DESKTOP_MENU_SHORTCUTS: readonly ShortcutDefinition[] = [
  { id: 'new-project', accelerator: 'CmdOrCtrl+N', label: 'New Project', scope: 'menu', registerInMenu: true },
  { id: 'open-project', accelerator: 'CmdOrCtrl+O', label: 'Open Project', scope: 'menu', registerInMenu: true },
  { id: 'save-project', accelerator: 'CmdOrCtrl+S', label: 'Save', scope: 'menu', registerInMenu: true },
  { id: 'save-project-as', accelerator: 'CmdOrCtrl+Shift+S', label: 'Save As', scope: 'menu', registerInMenu: true },
  { id: 'import-project', accelerator: 'CmdOrCtrl+I', label: 'Import Project', scope: 'menu', registerInMenu: true },
  { id: 'export-project', accelerator: 'CmdOrCtrl+E', label: 'Export Project', scope: 'menu', registerInMenu: true },
  { id: 'close-project', accelerator: 'CmdOrCtrl+Shift+W', label: 'Close Project', scope: 'menu', registerInMenu: true },
  { id: 'exit-app', accelerator: 'Alt+F4', label: 'Exit', scope: 'menu', registerInMenu: false },

  // Keep Undo/Redo as display-only menu accelerators so native <input> undo
  // and board useGlobalHistoryStore undo both work cleanly with zero double-fire.
  { id: 'edit-undo', accelerator: 'CmdOrCtrl+Z', label: 'Undo', scope: 'app', registerInMenu: false },
  { id: 'edit-redo', accelerator: 'CmdOrCtrl+Y', label: 'Redo', scope: 'app', registerInMenu: false },

  { id: 'view-reload', accelerator: 'CmdOrCtrl+R', label: 'Reload', scope: 'menu', registerInMenu: true },
  { id: 'view-fullscreen', accelerator: 'F11', label: 'Toggle Fullscreen', scope: 'menu', registerInMenu: true },
  { id: 'view-zoom-in', accelerator: 'CmdOrCtrl+Plus', label: 'Zoom In', scope: 'menu', registerInMenu: true },
  { id: 'view-zoom-out', accelerator: 'CmdOrCtrl+-', label: 'Zoom Out', scope: 'menu', registerInMenu: true },
  { id: 'view-zoom-reset', accelerator: 'CmdOrCtrl+0', label: 'Reset Zoom', scope: 'menu', registerInMenu: true },
];

/**
 * Unmodified single-key shortcuts owned by the 3D canvas/board.
 * Unit tests verify no desktop menu shortcut collides with these.
 */
export const RESERVED_CANVAS_SHORTCUTS = new Set([
  '1', '2', '3', '4', '5', '6',
  'G', 'L', 'S', 'A', 'W', 'N', 'P', 'R', 'D', 'Z',
  'Delete', 'Enter', 'Escape', '[', ']', 'PageUp', 'PageDown',
]);

export function normalizeAccelerator(accel: string): string {
  return accel
    .split('+')
    .map((part) => part.trim().toLowerCase())
    .map((part) => {
      if (part === 'cmdorctrl' || part === 'ctrl' || part === 'commandorcontrol') return 'ctrl';
      if (part === 'plus' || part === '=') return '+';
      return part;
    })
    .sort()
    .join('+');
}

export function findShortcutConflicts(
  shortcuts: readonly ShortcutDefinition[] = DESKTOP_MENU_SHORTCUTS
): Array<{ accelerator: string; ids: string[] }> {
  const buckets = new Map<string, string[]>();
  for (const s of shortcuts) {
    const key = normalizeAccelerator(s.accelerator);
    const list = buckets.get(key) ?? [];
    list.push(s.id);
    buckets.set(key, list);
  }
  const conflicts: Array<{ accelerator: string; ids: string[] }> = [];
  for (const [accelerator, ids] of buckets.entries()) {
    if (ids.length > 1) conflicts.push({ accelerator, ids });
  }
  return conflicts;
}

export function findCanvasConflicts(
  shortcuts: readonly ShortcutDefinition[] = DESKTOP_MENU_SHORTCUTS
): string[] {
  const collisions: string[] = [];
  for (const s of shortcuts) {
    const parts = s.accelerator.split('+').map((p) => p.trim());
    if (parts.length === 1 && RESERVED_CANVAS_SHORTCUTS.has(parts[0])) {
      collisions.push(s.id);
    }
  }
  return collisions;
}

export const MIN_ZOOM_FACTOR = 0.5;
export const MAX_ZOOM_FACTOR = 2.0;
export const ZOOM_STEP = 0.1;

export function computeNextZoomFactor(
  current: number,
  action: 'in' | 'out' | 'reset'
): number {
  if (action === 'reset') return 1.0;
  const base = Number.isFinite(current) ? current : 1.0;
  const delta = action === 'in' ? ZOOM_STEP : -ZOOM_STEP;
  const next = Math.round((base + delta) * 100) / 100;
  return Math.max(MIN_ZOOM_FACTOR, Math.min(MAX_ZOOM_FACTOR, next));
}
