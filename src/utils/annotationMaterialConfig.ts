import type { BoardType } from '../types/board';
import type { StrokeToolKind } from '../types/drawing';

export interface PaletteSwatch {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
}

export interface StrokeMaterialParams {
  /** Base core coverage in [0..1] */
  readonly baseCoverage: number;
  /** Minimum core coverage after grain modulation (chalk grain depth) */
  readonly minCoverage: number;
  /** Low-frequency longitudinal density variation amplitude [0..1] */
  readonly densityVariation: number;
  /** World-unit wavelength for low-frequency density variation */
  readonly densityWavelength: number;
  /** Primary grain wavelength in world units (0 = no grain) */
  readonly grainWavelength: number;
  /** Secondary coarse clumping wavelength in world units (0 = no grain) */
  readonly clumpWavelength: number;
  /** Close-up fine micro-tooth wavelength in world units (0 = no grain) */
  readonly microWavelength: number;
  /** Strength of grain breakup [0..1] (0 for whiteboard markers) */
  readonly grainStrength: number;
  /** Edge irregularity fraction of half-width [0..1] */
  readonly edgeBreakup: number;
  /** World-unit wavelength of edge irregularity */
  readonly edgeWavelength: number;
  /** Extra visual-only ribbon padding as fraction of half-width (dust haze; 0 for markers) */
  readonly hazePadRatio: number;
  /** Peak opacity of faint non-glow chalk powder haze in outer band [0..1] */
  readonly hazeOpacity: number;
  /** Subtle cross-stroke darkening tint multiplier for marker ink [0..1] */
  readonly overlapDarken: number;
  /** Flat-fill directional streak amplitude [0..1] (used in Stage 2 shapes) */
  readonly fillStreakStrength: number;
  /** Subtle text-box canvas grain depth [0..1] (used in Stage 2 text boxes) */
  readonly textGrainStrength: number;
  /** Visual anti-alias edge softness multiplier relative to fwidth */
  readonly edgeSoftness: number;
  /** Thin strokes break up slightly more on chalkboard */
  readonly thinBreakupBoost: number;
  /** Thick strokes reveal richer grain on chalkboard */
  readonly thickGrainBoost: number;
  /** True when shader uses chalk powder/grain model; false for smooth marker ink */
  readonly isChalk: boolean;
}

export interface BoardAnnotationConfig {
  readonly boardType: BoardType;
  readonly rendererKind: 'chalk' | 'marker';
  /** Base sRGB board surface color used for contrast checks */
  readonly surfaceHex: string;
  /** Darkest / lightest surface variation hex for worst-case contrast checks */
  readonly worstCaseSurfaceHex: string;
  readonly toolLabels: Readonly<Record<StrokeToolKind, string>>;
  readonly toolDescriptions: Readonly<Record<StrokeToolKind, string>>;
  readonly defaultToolColors: Readonly<Record<StrokeToolKind, string>>;
  readonly palette: ReadonlyArray<PaletteSwatch>;
  readonly tools: Readonly<Record<StrokeToolKind, StrokeMaterialParams>>;
  /** Color pipeline mode shared by ALL annotation kinds */
  readonly colorPipeline: 'unlit-exact-srgb';
}

/** Exact base sRGB surface colors from `src/utils/textures.ts` */
export const CHALKBOARD_SURFACE_HEX = '#153125';
export const CHALKBOARD_LIGHTEST_HEX = '#1E3E30';
export const WHITEBOARD_SURFACE_HEX = '#EFF1F2';
export const WHITEBOARD_DARKEST_HEX = '#E2E5E7';

/**
 * Approved Stage 0 chalkboard palette (all >= 4.5:1 text contrast on #153125).
 */
export const CHALK_PALETTE: ReadonlyArray<PaletteSwatch> = Object.freeze([
  Object.freeze({ id: 'chalk-white', label: 'Chalk White', hex: '#F2F0E6' }),
  Object.freeze({ id: 'chalk-yellow', label: 'Yellow Chalk', hex: '#F6D860' }),
  Object.freeze({ id: 'chalk-pink', label: 'Pink Chalk', hex: '#F29DB8' }),
  Object.freeze({ id: 'chalk-sky', label: 'Sky Chalk', hex: '#8EC9F2' }),
  Object.freeze({ id: 'chalk-orange', label: 'Orange Chalk', hex: '#F2A65A' }),
  Object.freeze({ id: 'chalk-mint', label: 'Mint Chalk', hex: '#A8E0B0' }),
]);

/**
 * Whiteboard dry-erase marker palette.
 * Orange remains `#C2590A` pending visual choice among `#C2590A`, `#B05000`, `#9E4700`
 * in the Stage 1 Material Lab.
 */
export const MARKER_ORANGE_CANDIDATES: ReadonlyArray<PaletteSwatch> = Object.freeze([
  Object.freeze({ id: 'orange-c2590a', label: 'Orange #C2590A', hex: '#C2590A' }),
  Object.freeze({ id: 'orange-b05000', label: 'Orange #B05000', hex: '#B05000' }),
  Object.freeze({ id: 'orange-9e4700', label: 'Orange #9E4700', hex: '#9E4700' }),
]);

export const MARKER_PALETTE: ReadonlyArray<PaletteSwatch> = Object.freeze([
  Object.freeze({ id: 'marker-black', label: 'Black Marker', hex: '#1B1F24' }),
  Object.freeze({ id: 'marker-blue', label: 'Blue Marker', hex: '#1555B0' }),
  Object.freeze({ id: 'marker-red', label: 'Red Marker', hex: '#B81F25' }),
  Object.freeze({ id: 'marker-green', label: 'Green Marker', hex: '#157347' }),
  Object.freeze({ id: 'marker-orange', label: 'Orange Marker', hex: '#C2590A' }),
  Object.freeze({ id: 'marker-purple', label: 'Purple Marker', hex: '#6B329B' }),
]);

export interface ChalkMaterialPrefs {
  grainStrength: number;
  baseCoverage: number;
  edgeBreakup: number;
  hazeOpacity: number;
  hazePadRatio: number;
  microWavelength: number;
  fillStreakStrength: number;
  textGrainStrength: number;
}

export interface MarkerMaterialPrefs {
  densityVariation: number;
  edgeBreakup: number;
  overlapDarken: number;
  fillStreakStrength: number;
}

export interface MaterialParamRange<K extends string = string> {
  readonly key: K;
  readonly label: string;
  readonly description: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly decimals: number;
}

/**
 * OFFICIAL APPROVED BEBOARD PRODUCTION DEFAULTS — SINGLE SOURCE OF TRUTH.
 * Never mutate at runtime or overwrite with user preferences.
 */
export const OFFICIAL_CHALK_DEFAULTS: Readonly<ChalkMaterialPrefs> = Object.freeze({
  grainStrength: 0.34,
  baseCoverage: 1.0,
  edgeBreakup: 0.16,
  hazeOpacity: 0.35,
  hazePadRatio: 0.34,
  microWavelength: 0.014,
  fillStreakStrength: 0.0,
  textGrainStrength: 0.23,
});

export const OFFICIAL_MARKER_DEFAULTS: Readonly<MarkerMaterialPrefs> = Object.freeze({
  densityVariation: 0.2,
  edgeBreakup: 0.065,
  overlapDarken: 0.19,
  fillStreakStrength: 0.2,
});

export const CHALK_PARAM_RANGES: ReadonlyArray<MaterialParamRange<keyof ChalkMaterialPrefs>> =
  Object.freeze([
    Object.freeze({
      key: 'grainStrength',
      label: 'Grain Strength',
      description: 'How strongly slate texture shows through chalk strokes',
      min: 0,
      max: 1,
      step: 0.02,
      decimals: 2,
    }),
    Object.freeze({
      key: 'baseCoverage',
      label: 'Base Coverage',
      description: 'Peak opacity of chalk pigment on raised slate areas',
      min: 0.5,
      max: 1,
      step: 0.01,
      decimals: 2,
    }),
    Object.freeze({
      key: 'edgeBreakup',
      label: 'Edge Breakup',
      description: 'Organic irregularity along chalk stroke edges',
      min: 0,
      max: 0.45,
      step: 0.01,
      decimals: 2,
    }),
    Object.freeze({
      key: 'hazeOpacity',
      label: 'Powder Haze Opacity',
      description: 'Visibility of fine chalk dust halo around strokes',
      min: 0,
      max: 0.5,
      step: 0.01,
      decimals: 2,
    }),
    Object.freeze({
      key: 'hazePadRatio',
      label: 'Haze Width',
      description: 'Spread width of outer chalk dust relative to stroke thickness',
      min: 0,
      max: 0.65,
      step: 0.02,
      decimals: 2,
    }),
    Object.freeze({
      key: 'microWavelength',
      label: 'Micro Texture Scale',
      description: 'Fine chalk powder scale visible when zoomed in closely',
      min: 0.008,
      max: 0.05,
      step: 0.001,
      decimals: 3,
    }),
    Object.freeze({
      key: 'fillStreakStrength',
      label: 'Fill Streak Strength',
      description: 'Soft hand-rubbed directional variation inside filled shapes',
      min: 0,
      max: 0.35,
      step: 0.01,
      decimals: 2,
    }),
    Object.freeze({
      key: 'textGrainStrength',
      label: 'Text Grain Strength',
      description: 'Subtle chalk texture on transparent-background board text',
      min: 0,
      max: 0.45,
      step: 0.01,
      decimals: 2,
    }),
  ]);

export const MARKER_PARAM_RANGES: ReadonlyArray<MaterialParamRange<keyof MarkerMaterialPrefs>> =
  Object.freeze([
    Object.freeze({
      key: 'densityVariation',
      label: 'Ink Density Variation',
      description: 'Natural ink flow variation along dry-erase marker strokes',
      min: 0,
      max: 0.35,
      step: 0.005,
      decimals: 3,
    }),
    Object.freeze({
      key: 'edgeBreakup',
      label: 'Edge Irregularity',
      description: 'Subtle nib wobble along smooth dry-erase stroke edges',
      min: 0,
      max: 0.12,
      step: 0.005,
      decimals: 3,
    }),
    Object.freeze({
      key: 'overlapDarken',
      label: 'Overlap Darkening',
      description: 'Controlled wet-ink pooling richness near edges and crossings',
      min: 0,
      max: 0.4,
      step: 0.01,
      decimals: 2,
    }),
    Object.freeze({
      key: 'fillStreakStrength',
      label: 'Fill Streak Strength',
      description: 'Broad chisel-tip marker pass variation inside filled shapes',
      min: 0,
      max: 0.35,
      step: 0.005,
      decimals: 3,
    }),
  ]);

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function clampChalkMaterialPrefs(
  input: Partial<Record<keyof ChalkMaterialPrefs, unknown>> | null | undefined
): ChalkMaterialPrefs {
  const src = input && typeof input === 'object' ? input : {};
  const out: ChalkMaterialPrefs = { ...OFFICIAL_CHALK_DEFAULTS };
  for (const r of CHALK_PARAM_RANGES) {
    out[r.key] = clampFinite(src[r.key], r.min, r.max, OFFICIAL_CHALK_DEFAULTS[r.key]);
  }
  return out;
}

export function clampMarkerMaterialPrefs(
  input: Partial<Record<keyof MarkerMaterialPrefs, unknown>> | null | undefined
): MarkerMaterialPrefs {
  const src = input && typeof input === 'object' ? input : {};
  const out: MarkerMaterialPrefs = { ...OFFICIAL_MARKER_DEFAULTS };
  for (const r of MARKER_PARAM_RANGES) {
    out[r.key] = clampFinite(src[r.key], r.min, r.max, OFFICIAL_MARKER_DEFAULTS[r.key]);
  }
  return out;
}

export function isChalkEqualToDefault(prefs: Readonly<ChalkMaterialPrefs>): boolean {
  return CHALK_PARAM_RANGES.every(
    (r) => Math.abs(prefs[r.key] - OFFICIAL_CHALK_DEFAULTS[r.key]) < 1e-6
  );
}

export function isMarkerEqualToDefault(prefs: Readonly<MarkerMaterialPrefs>): boolean {
  return MARKER_PARAM_RANGES.every(
    (r) => Math.abs(prefs[r.key] - OFFICIAL_MARKER_DEFAULTS[r.key]) < 1e-6
  );
}

const CHALK_CONFIG: BoardAnnotationConfig = Object.freeze({
  boardType: 'chalkboard',
  rendererKind: 'chalk',
  surfaceHex: CHALKBOARD_SURFACE_HEX,
  worstCaseSurfaceHex: CHALKBOARD_LIGHTEST_HEX,
  toolLabels: Object.freeze({
    pen: 'Chalk',
    sketch: 'Soft Chalk',
  }),
  toolDescriptions: Object.freeze({
    pen: 'Crisp chalk stick with fine board tooth & light dust',
    sketch: 'Broad side-chalk with heavier grain & natural taper',
  }),
  defaultToolColors: Object.freeze({
    pen: '#F2F0E6',
    sketch: '#F6D860',
  }),
  palette: CHALK_PALETTE,
  colorPipeline: 'unlit-exact-srgb',
  tools: Object.freeze({
    pen: Object.freeze({
      ...OFFICIAL_CHALK_DEFAULTS,
      minCoverage: 0.72,
      densityVariation: 0.12,
      densityWavelength: 0.72,
      grainWavelength: 0.026,
      clumpWavelength: 0.095,
      edgeWavelength: 0.055,
      overlapDarken: 0.0,
      edgeSoftness: 1.15,
      thinBreakupBoost: 0.28,
      thickGrainBoost: 0.32,
      isChalk: true,
    }),
    sketch: Object.freeze({
      ...OFFICIAL_CHALK_DEFAULTS,
      baseCoverage: Math.max(0.5, OFFICIAL_CHALK_DEFAULTS.baseCoverage - 0.06),
      grainStrength: Math.min(1, OFFICIAL_CHALK_DEFAULTS.grainStrength + 0.14),
      edgeBreakup: Math.min(0.45, OFFICIAL_CHALK_DEFAULTS.edgeBreakup + 0.06),
      hazePadRatio: Math.min(0.65, OFFICIAL_CHALK_DEFAULTS.hazePadRatio + 0.04),
      minCoverage: 0.56,
      densityVariation: 0.18,
      densityWavelength: 0.58,
      grainWavelength: 0.030,
      clumpWavelength: 0.115,
      edgeWavelength: 0.068,
      overlapDarken: 0.0,
      edgeSoftness: 1.35,
      thinBreakupBoost: 0.34,
      thickGrainBoost: 0.40,
      isChalk: true,
    }),
  }),
});

const MARKER_CONFIG: BoardAnnotationConfig = Object.freeze({
  boardType: 'whiteboard',
  rendererKind: 'marker',
  surfaceHex: WHITEBOARD_SURFACE_HEX,
  worstCaseSurfaceHex: WHITEBOARD_DARKEST_HEX,
  toolLabels: Object.freeze({
    pen: 'Fine Marker',
    sketch: 'Broad Marker',
  }),
  toolDescriptions: Object.freeze({
    pen: 'Smooth bullet-tip dry-erase marker with crisp ink',
    sketch: 'Chisel-tip broad marker with subtle tapered flow',
  }),
  defaultToolColors: Object.freeze({
    pen: '#1B1F24',
    sketch: '#1555B0',
  }),
  palette: MARKER_PALETTE,
  colorPipeline: 'unlit-exact-srgb',
  tools: Object.freeze({
    pen: Object.freeze({
      ...OFFICIAL_MARKER_DEFAULTS,
      baseCoverage: 0.96,
      minCoverage: 0.92,
      densityWavelength: 0.85,
      grainWavelength: 0.0,
      clumpWavelength: 0.0,
      microWavelength: 0.0,
      grainStrength: 0.0,
      edgeWavelength: 0.14,
      hazePadRatio: 0.0,
      hazeOpacity: 0.0,
      textGrainStrength: 0.0,
      edgeSoftness: 1.0,
      thinBreakupBoost: 0.0,
      thickGrainBoost: 0.0,
      isChalk: false,
    }),
    sketch: Object.freeze({
      ...OFFICIAL_MARKER_DEFAULTS,
      baseCoverage: 0.94,
      minCoverage: 0.90,
      densityWavelength: 0.72,
      grainWavelength: 0.0,
      clumpWavelength: 0.0,
      microWavelength: 0.0,
      grainStrength: 0.0,
      edgeWavelength: 0.12,
      hazePadRatio: 0.0,
      hazeOpacity: 0.0,
      textGrainStrength: 0.0,
      edgeSoftness: 1.0,
      thinBreakupBoost: 0.0,
      thickGrainBoost: 0.0,
      isChalk: false,
    }),
  }),
});

/**
 * Pure renderer-selection entry point.
 * Depends STRICTLY on `boardType` — NEVER on UI theme (`light` / `dark`).
 */
export function getAnnotationMaterialConfig(
  boardType: BoardType
): BoardAnnotationConfig {
  return boardType === 'whiteboard' ? MARKER_CONFIG : CHALK_CONFIG;
}

/**
 * Deterministic 32-bit FNV-1a hash mapping any object ID to a stable float seed in [0, 1000).
 * Guarantees zero `Math.random()` usage during rendering.
 */
export function hashStringToSeed(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 100000) / 100;
}

export function resolveStrokeSeed(
  stroke: { id: string; grainSeed?: number }
): number {
  if (typeof stroke.grainSeed === 'number' && Number.isFinite(stroke.grainSeed)) {
    return stroke.grainSeed;
  }
  return hashStringToSeed(stroke.id);
}

function srgbChannelToLinear(byteVal: number): number {
  const c = Math.max(0, Math.min(255, byteVal)) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [r, g, b];
  }
  return null;
}

export function computeRelativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0;
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

export function computeColorContrastRatio(hexA: string, hexB: string): number {
  const la = computeRelativeLuminance(hexA);
  const lb = computeRelativeLuminance(hexB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function isLowContrastOnBoard(
  colorHex: string,
  boardType: BoardType,
  minRatio = 3.0
): boolean {
  const cfg = getAnnotationMaterialConfig(boardType);
  return computeColorContrastRatio(colorHex, cfg.surfaceHex) < minRatio;
}
