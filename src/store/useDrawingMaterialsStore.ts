import { create } from 'zustand';
import type { BoardType } from '../types/board';
import type { StrokeToolKind } from '../types/drawing';
import {
  type ChalkMaterialPrefs,
  type MarkerMaterialPrefs,
  type StrokeMaterialParams,
  CHALK_PARAM_RANGES,
  MARKER_PARAM_RANGES,
  OFFICIAL_CHALK_DEFAULTS,
  OFFICIAL_MARKER_DEFAULTS,
  clampChalkMaterialPrefs,
  clampMarkerMaterialPrefs,
  isChalkEqualToDefault,
  isMarkerEqualToDefault,
} from '../utils/annotationMaterialConfig';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';

export const DRAWING_MATERIALS_STORAGE_KEY = 'beboard.drawingMaterials.v1';
export const DRAWING_MATERIALS_SCHEMA_VERSION = 1;

export type MaterialComparisonMode = 'default' | 'custom';

export interface PersistedDrawingMaterialsV1 {
  version: typeof DRAWING_MATERIALS_SCHEMA_VERSION;
  chalk: ChalkMaterialPrefs;
  marker: MarkerMaterialPrefs;
  comparisonMode: MaterialComparisonMode;
}

export interface LoadedDrawingMaterials {
  chalk: ChalkMaterialPrefs;
  marker: MarkerMaterialPrefs;
  comparisonMode: MaterialComparisonMode;
  parsedOk: boolean;
}

export function getDefaultDrawingMaterialsPayload(): PersistedDrawingMaterialsV1 {
  return {
    version: DRAWING_MATERIALS_SCHEMA_VERSION,
    chalk: { ...OFFICIAL_CHALK_DEFAULTS },
    marker: { ...OFFICIAL_MARKER_DEFAULTS },
    comparisonMode: 'custom',
  };
}

/**
 * Safely parses, migrates, and clamps persisted drawing material preferences.
 * Any missing, invalid, non-finite, or wrong-version field falls back to the
 * official approved production defaults without throwing.
 */
export function loadDrawingMaterialsFromStorage(): LoadedDrawingMaterials {
  const defaults = getDefaultDrawingMaterialsPayload();
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...defaults, parsedOk: true };
    }
    const raw = readCaseStorageItem(DRAWING_MATERIALS_STORAGE_KEY);
    if (!raw) {
      return { ...defaults, parsedOk: true };
    }
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...defaults, parsedOk: false };
    }

    // Backward-compatible: accept version 1 or missing version object containing chalk/marker
    const version = parsed.version;
    if (version !== undefined && version !== DRAWING_MATERIALS_SCHEMA_VERSION) {
      return { ...defaults, parsedOk: false };
    }

    const chalk = clampChalkMaterialPrefs(
      parsed.chalk as Partial<Record<keyof ChalkMaterialPrefs, unknown>> | undefined
    );
    const marker = clampMarkerMaterialPrefs(
      parsed.marker as Partial<Record<keyof MarkerMaterialPrefs, unknown>> | undefined
    );
    const comparisonMode: MaterialComparisonMode =
      parsed.comparisonMode === 'default' || parsed.comparisonMode === 'custom'
        ? parsed.comparisonMode
        : 'custom';

    return { chalk, marker, comparisonMode, parsedOk: true };
  } catch {
    return { ...defaults, parsedOk: false };
  }
}

function saveDrawingMaterialsToStorage(payload: PersistedDrawingMaterialsV1): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    writeCaseStorageItem(DRAWING_MATERIALS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode failures gracefully
  }
}

/**
 * Resolves the effective shader override for a given board & tool class.
 * - Returns `undefined` when comparisonMode === 'default' OR prefs match official defaults
 *   so default users share the exact un-overridden production material cache entries.
 * - Chalk prefs NEVER affect whiteboard; marker prefs NEVER affect chalkboard.
 */
export function resolveEffectiveMaterialOverride(
  boardType: BoardType,
  chalk: Readonly<ChalkMaterialPrefs>,
  marker: Readonly<MarkerMaterialPrefs>,
  comparisonMode: MaterialComparisonMode,
  toolClass: StrokeToolKind = 'pen'
): Partial<StrokeMaterialParams> | undefined {
  if (comparisonMode === 'default') return undefined;

  if (boardType === 'chalkboard') {
    if (isChalkEqualToDefault(chalk)) return undefined;
    if (toolClass === 'sketch') {
      return {
        grainStrength: Math.min(1, chalk.grainStrength + 0.14),
        baseCoverage: Math.max(0.5, chalk.baseCoverage - 0.06),
        edgeBreakup: Math.min(0.45, chalk.edgeBreakup + 0.06),
        hazeOpacity: chalk.hazeOpacity,
        hazePadRatio: Math.min(0.65, chalk.hazePadRatio + 0.04),
        microWavelength: chalk.microWavelength,
        fillStreakStrength: chalk.fillStreakStrength,
        textGrainStrength: chalk.textGrainStrength,
      };
    }
    return {
      grainStrength: chalk.grainStrength,
      baseCoverage: chalk.baseCoverage,
      edgeBreakup: chalk.edgeBreakup,
      hazeOpacity: chalk.hazeOpacity,
      hazePadRatio: chalk.hazePadRatio,
      microWavelength: chalk.microWavelength,
      fillStreakStrength: chalk.fillStreakStrength,
      textGrainStrength: chalk.textGrainStrength,
    };
  }

  // Whiteboard markers: NEVER include chalk grain, dust haze, or micro-tooth
  if (isMarkerEqualToDefault(marker)) return undefined;
  return {
    densityVariation: marker.densityVariation,
    edgeBreakup: marker.edgeBreakup,
    overlapDarken: marker.overlapDarken,
    fillStreakStrength: marker.fillStreakStrength,
  };
}

/**
 * Returns the effective chalkboard text grain override (or undefined for default / whiteboard).
 */
export function resolveEffectiveTextGrainOverride(
  boardType: BoardType,
  chalk: Readonly<ChalkMaterialPrefs>,
  comparisonMode: MaterialComparisonMode
): number | undefined {
  if (boardType !== 'chalkboard' || comparisonMode === 'default') return undefined;
  if (Math.abs(chalk.textGrainStrength - OFFICIAL_CHALK_DEFAULTS.textGrainStrength) < 1e-6) {
    return undefined;
  }
  return chalk.textGrainStrength;
}

/**
 * Returns the effective outer haze pad ratio for a board/tool, keeping board hit proxies unpadded.
 */
export function resolveEffectiveHazePadRatio(
  boardType: BoardType,
  chalk: Readonly<ChalkMaterialPrefs>,
  comparisonMode: MaterialComparisonMode,
  toolClass: StrokeToolKind = 'pen'
): number {
  if (boardType !== 'chalkboard') return 0;
  const base =
    comparisonMode === 'default'
      ? OFFICIAL_CHALK_DEFAULTS.hazePadRatio
      : chalk.hazePadRatio;
  return toolClass === 'sketch' ? Math.min(0.65, base + 0.04) : base;
}

const CHALK_RANGE_MAP = new Map(CHALK_PARAM_RANGES.map((r) => [r.key, r]));
const MARKER_RANGE_MAP = new Map(MARKER_PARAM_RANGES.map((r) => [r.key, r]));

interface DrawingMaterialsStoreState {
  chalk: ChalkMaterialPrefs;
  marker: MarkerMaterialPrefs;
  comparisonMode: MaterialComparisonMode;
  isDialogOpen: boolean;
  activeTab: BoardType;
  metadataParsedOk: boolean;

  setChalkParam: <K extends keyof ChalkMaterialPrefs>(key: K, value: number) => void;
  setMarkerParam: <K extends keyof MarkerMaterialPrefs>(key: K, value: number) => void;
  setComparisonMode: (mode: MaterialComparisonMode) => void;
  resetChalk: () => void;
  resetMarker: () => void;
  resetAll: () => void;
  openDialog: (tab?: BoardType) => void;
  closeDialog: () => void;
  setActiveTab: (tab: BoardType) => void;
  hydrateFromStorage: () => void;
}

const initialLoaded = loadDrawingMaterialsFromStorage();

export const useDrawingMaterialsStore = create<DrawingMaterialsStoreState>((set, get) => ({
  chalk: initialLoaded.chalk,
  marker: initialLoaded.marker,
  comparisonMode: initialLoaded.comparisonMode,
  isDialogOpen: false,
  activeTab: 'chalkboard',
  metadataParsedOk: initialLoaded.parsedOk,

  setChalkParam: (key, value) => {
    const range = CHALK_RANGE_MAP.get(key);
    if (!range) return;
    const clamped =
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(range.min, Math.min(range.max, value))
        : OFFICIAL_CHALK_DEFAULTS[key];
    const nextChalk = { ...get().chalk, [key]: clamped };
    const nextMode: MaterialComparisonMode = 'custom';
    saveDrawingMaterialsToStorage({
      version: DRAWING_MATERIALS_SCHEMA_VERSION,
      chalk: nextChalk,
      marker: get().marker,
      comparisonMode: nextMode,
    });
    set({ chalk: nextChalk, comparisonMode: nextMode });
  },

  setMarkerParam: (key, value) => {
    const range = MARKER_RANGE_MAP.get(key);
    if (!range) return;
    const clamped =
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(range.min, Math.min(range.max, value))
        : OFFICIAL_MARKER_DEFAULTS[key];
    const nextMarker = { ...get().marker, [key]: clamped };
    const nextMode: MaterialComparisonMode = 'custom';
    saveDrawingMaterialsToStorage({
      version: DRAWING_MATERIALS_SCHEMA_VERSION,
      chalk: get().chalk,
      marker: nextMarker,
      comparisonMode: nextMode,
    });
    set({ marker: nextMarker, comparisonMode: nextMode });
  },

  setComparisonMode: (mode) => {
    const safeMode: MaterialComparisonMode = mode === 'default' ? 'default' : 'custom';
    saveDrawingMaterialsToStorage({
      version: DRAWING_MATERIALS_SCHEMA_VERSION,
      chalk: get().chalk,
      marker: get().marker,
      comparisonMode: safeMode,
    });
    set({ comparisonMode: safeMode });
  },

  resetChalk: () => {
    const nextChalk: ChalkMaterialPrefs = { ...OFFICIAL_CHALK_DEFAULTS };
    saveDrawingMaterialsToStorage({
      version: DRAWING_MATERIALS_SCHEMA_VERSION,
      chalk: nextChalk,
      marker: get().marker,
      comparisonMode: get().comparisonMode,
    });
    set({ chalk: nextChalk });
  },

  resetMarker: () => {
    const nextMarker: MarkerMaterialPrefs = { ...OFFICIAL_MARKER_DEFAULTS };
    saveDrawingMaterialsToStorage({
      version: DRAWING_MATERIALS_SCHEMA_VERSION,
      chalk: get().chalk,
      marker: nextMarker,
      comparisonMode: get().comparisonMode,
    });
    set({ marker: nextMarker });
  },

  resetAll: () => {
    const payload = getDefaultDrawingMaterialsPayload();
    saveDrawingMaterialsToStorage(payload);
    set({
      chalk: payload.chalk,
      marker: payload.marker,
      comparisonMode: payload.comparisonMode,
    });
  },

  openDialog: (tab) => {
    set((s) => ({
      isDialogOpen: true,
      activeTab: tab ?? s.activeTab,
    }));
  },

  closeDialog: () => set({ isDialogOpen: false }),

  setActiveTab: (tab) => set({ activeTab: tab }),

  hydrateFromStorage: () => {
    const loaded = loadDrawingMaterialsFromStorage();
    set({
      chalk: loaded.chalk,
      marker: loaded.marker,
      comparisonMode: loaded.comparisonMode,
      isDialogOpen: false,
      metadataParsedOk: loaded.parsedOk,
    });
  },
}));
