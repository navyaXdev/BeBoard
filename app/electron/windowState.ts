import fs from 'node:fs';
import path from 'node:path';

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PersistedWindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized: boolean;
}

export const WINDOW_MIN_WIDTH = 960;
export const WINDOW_MIN_HEIGHT = 600;
export const WINDOW_MAX_WIDTH = 4096;
export const WINDOW_MAX_HEIGHT = 2560;
const MIN_VISIBLE_PX_X = 160;
const MIN_VISIBLE_PX_Y = 100;

function isFiniteInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function getIntersectionArea(
  rect: { x: number; y: number; width: number; height: number },
  area: DisplayWorkArea
): { overlapX: number; overlapY: number } {
  const left = Math.max(rect.x, area.x);
  const right = Math.min(rect.x + rect.width, area.x + area.width);
  const top = Math.max(rect.y, area.y);
  const bottom = Math.min(rect.y + rect.height, area.y + area.height);
  return {
    overlapX: Math.max(0, right - left),
    overlapY: Math.max(0, bottom - top),
  };
}

/**
 * Pure validator ensuring persisted window dimensions & coordinates are safe
 * to restore across monitor unplugs, DPI changes, and corrupted JSON files.
 */
export function sanitizeWindowState(
  raw: unknown,
  displays: readonly DisplayWorkArea[],
  fallback: { width: number; height: number }
): PersistedWindowState {
  const safeFallback: PersistedWindowState = {
    width: Math.max(WINDOW_MIN_WIDTH, Math.min(WINDOW_MAX_WIDTH, Math.round(fallback.width))),
    height: Math.max(WINDOW_MIN_HEIGHT, Math.min(WINDOW_MAX_HEIGHT, Math.round(fallback.height))),
    isMaximized: false,
  };

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return safeFallback;
  }

  const obj = raw as Record<string, unknown>;
  const rawW = isFiniteInt(obj.width) ? Math.round(obj.width) : safeFallback.width;
  const rawH = isFiniteInt(obj.height) ? Math.round(obj.height) : safeFallback.height;

  const width = Math.max(WINDOW_MIN_WIDTH, Math.min(WINDOW_MAX_WIDTH, rawW));
  const height = Math.max(WINDOW_MIN_HEIGHT, Math.min(WINDOW_MAX_HEIGHT, rawH));
  const isMaximized = obj.isMaximized === true;

  if (isFiniteInt(obj.x) && isFiniteInt(obj.y) && displays.length > 0) {
    const x = Math.round(obj.x);
    const y = Math.round(obj.y);
    const candidate = { x, y, width, height };
    const visibleOnAnyDisplay = displays.some((area) => {
      const { overlapX, overlapY } = getIntersectionArea(candidate, area);
      return overlapX >= MIN_VISIBLE_PX_X && overlapY >= MIN_VISIBLE_PX_Y;
    });

    if (visibleOnAnyDisplay) {
      return { width, height, x, y, isMaximized };
    }
  }

  return { width, height, isMaximized };
}

export function getWindowStatePath(userDataDir: string): string {
  return path.join(userDataDir, 'window-state.json');
}

export function loadWindowState(
  userDataDir: string,
  displays: readonly DisplayWorkArea[],
  fallback: { width: number; height: number }
): PersistedWindowState {
  const filePath = getWindowStatePath(userDataDir);
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    const parsed: unknown = JSON.parse(text);
    return sanitizeWindowState(parsed, displays, fallback);
  } catch {
    return sanitizeWindowState(null, displays, fallback);
  }
}

export function saveWindowState(
  userDataDir: string,
  state: PersistedWindowState
): boolean {
  const filePath = getWindowStatePath(userDataDir);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    const clean: PersistedWindowState = {
      width: Math.max(WINDOW_MIN_WIDTH, Math.min(WINDOW_MAX_WIDTH, Math.round(state.width))),
      height: Math.max(WINDOW_MIN_HEIGHT, Math.min(WINDOW_MAX_HEIGHT, Math.round(state.height))),
      isMaximized: Boolean(state.isMaximized),
      ...(isFiniteInt(state.x) && isFiniteInt(state.y)
        ? { x: Math.round(state.x), y: Math.round(state.y) }
        : {}),
    };
    fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup failure
    }
    return false;
  }
}
