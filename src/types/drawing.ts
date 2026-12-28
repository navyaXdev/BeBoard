import type { BoardType } from './board';

export type StrokeToolKind = 'pen' | 'sketch';
export type DrawingInteractionMode = 'select' | 'pen' | 'sketch' | 'eraser';

export interface StrokePoint {
  x: number;
  y: number;
  /** Optional normalized pointer pressure in [0.15 .. 1.0] when device reports pressure */
  pressure?: number;
}

export interface DrawingStroke {
  id: string;
  tool: StrokeToolKind;
  color: string;
  /** World-unit stroke thickness */
  thickness: number;
  opacity: number;
  points: StrokePoint[];
  /** Natural curve smoothing factor [0..1] */
  smoothing: number;
  pressureSensitive: boolean;
  zIndex: number;
  createdAt: number;
  /** Optional deterministic grain seed (fallback: FNV-1a hash of `id`) */
  grainSeed?: number;
  /** Optional cumulative world arc-length offset at start (preserved across eraser splits; fallback: 0) */
  grainOffset?: number;
}

export interface ToolBrushSettings {
  color: string;
  thickness: number;
  opacity: number;
  smoothing: number;
  pressureSensitive: boolean;
}

export interface BoardToolPreferences {
  penSettings: ToolBrushSettings;
  sketchSettings: ToolBrushSettings;
}

export interface DrawingPreferences {
  penSettings: ToolBrushSettings;
  sketchSettings: ToolBrushSettings;
  eraserThickness: number;
  /** Optional per-board default brush settings (safe backward-compatible extension) */
  byBoard?: Partial<Record<BoardType, BoardToolPreferences>>;
}

export const DRAWINGS_STORAGE_KEY = 'beboard.drawings.v1';
export const DRAW_PREFS_STORAGE_KEY = 'beboard.drawPrefs.v1';
export const DRAW_RECENT_COLORS_KEY = 'beboard.drawcolors.v1';

export const MAX_DRAWING_STROKES = 800;
export const MAX_POINTS_PER_STROKE = 1200;
export const MAX_DRAW_HISTORY = 50;
export const DRAWING_BOARD_MARGIN = 0.16;

export const MIN_STROKE_THICKNESS = 0.015;
export const MAX_STROKE_THICKNESS = 0.36;
export const DEFAULT_PEN_THICKNESS = 0.065;
export const DEFAULT_SKETCH_THICKNESS = 0.085;

export const MIN_ERASER_THICKNESS = 0.1;
export const MAX_ERASER_THICKNESS = 5.0;
export const DEFAULT_ERASER_THICKNESS = 0.26;

/** Clamps an eraser diameter (world units) safely to [MIN_ERASER_THICKNESS, MAX_ERASER_THICKNESS]. */
export function clampEraserThickness(
  value: number,
  fallback: number = DEFAULT_ERASER_THICKNESS
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(MIN_ERASER_THICKNESS, Math.min(MAX_ERASER_THICKNESS, value));
}

/**
 * Computes a proportional pixel diameter for the live HUD eraser hit-footprint preview
 * across [MIN_ERASER_THICKNESS, MAX_ERASER_THICKNESS] so 5.0u fits without clipping.
 */
export function computeEraserPreviewDiameterPx(
  thickness: number,
  minPx: number = 8,
  maxPx: number = 84
): number {
  const clamped = clampEraserThickness(thickness);
  const span = MAX_ERASER_THICKNESS - MIN_ERASER_THICKNESS;
  const ratio = span > 0 ? (clamped - MIN_ERASER_THICKNESS) / span : 0;
  return Math.round(minPx + ratio * (maxPx - minPx));
}

export const DEFAULT_PEN_SETTINGS: ToolBrushSettings = {
  color: '#F2F0E6',
  thickness: DEFAULT_PEN_THICKNESS,
  opacity: 1.0,
  smoothing: 0.45,
  pressureSensitive: true,
};

export const DEFAULT_SKETCH_SETTINGS: ToolBrushSettings = {
  color: '#F4DF7D',
  thickness: DEFAULT_SKETCH_THICKNESS,
  opacity: 0.92,
  smoothing: 0.78,
  pressureSensitive: true,
};

export const DRAWING_COLOR_SWATCHES: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#F2F0E6', label: 'Chalk White' },
  { hex: '#F4DF7D', label: 'Canary Yellow' },
  { hex: '#E05A47', label: 'Case Red' },
  { hex: '#7CC6FE', label: 'Chalk Blue' },
  { hex: '#7AE582', label: 'Emerald Ink' },
  { hex: '#C9A46A', label: 'Brass Gold' },
  { hex: '#D9B4F2', label: 'Lavender Chalk' },
  { hex: '#2B2118', label: 'Dark Ink' },
];
