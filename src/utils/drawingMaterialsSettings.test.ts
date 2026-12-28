import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBoardStore } from '../store/useBoardStore';
import {
  DRAWING_MATERIALS_SCHEMA_VERSION,
  DRAWING_MATERIALS_STORAGE_KEY,
  loadDrawingMaterialsFromStorage,
  resolveEffectiveHazePadRatio,
  resolveEffectiveMaterialOverride,
  resolveEffectiveTextGrainOverride,
  useDrawingMaterialsStore,
} from '../store/useDrawingMaterialsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useThemeStore } from '../store/useThemeStore';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  OFFICIAL_CHALK_DEFAULTS,
  OFFICIAL_MARKER_DEFAULTS,
  clampChalkMaterialPrefs,
  clampMarkerMaterialPrefs,
  getAnnotationMaterialConfig,
  isChalkEqualToDefault,
  isMarkerEqualToDefault,
} from './annotationMaterialConfig';
import {
  acquireAnnotationMaterial,
  clearAnnotationMaterialCacheForTests,
  getAnnotationMaterialCacheStats,
  releaseAnnotationMaterial,
} from './annotationMaterialFactory';

function installMockStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  } as Storage;
  vi.stubGlobal('window', {
    localStorage: storage,
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  });
  return map;
}

describe('Production Drawing Materials Settings System', () => {
  beforeEach(() => {
    installMockStorage();
    clearAnnotationMaterialCacheForTests();
    useDrawingMaterialsStore.getState().resetAll();
    useDrawingMaterialsStore.getState().closeDialog();
    useBoardStore.setState({ boardType: 'chalkboard', bounds: { ...DEFAULT_BOUNDS } });
    useThemeStore.setState({ theme: 'light' });
    useDrawingsStore.setState({ strokes: [], selectedStrokeId: null, past: [], future: [] });
  });

  it('uses exact approved official chalk and marker defaults as single source of truth', () => {
    expect(OFFICIAL_CHALK_DEFAULTS).toEqual({
      grainStrength: 0.34,
      baseCoverage: 1.0,
      edgeBreakup: 0.16,
      hazeOpacity: 0.35,
      hazePadRatio: 0.34,
      microWavelength: 0.014,
      fillStreakStrength: 0.0,
      textGrainStrength: 0.23,
    });
    expect(OFFICIAL_MARKER_DEFAULTS).toEqual({
      densityVariation: 0.2,
      edgeBreakup: 0.065,
      overlapDarken: 0.19,
      fillStreakStrength: 0.2,
    });

    const chalkPen = getAnnotationMaterialConfig('chalkboard').tools.pen;
    expect(chalkPen.grainStrength).toBe(0.34);
    expect(chalkPen.baseCoverage).toBe(1.0);
    expect(chalkPen.edgeBreakup).toBe(0.16);
    expect(chalkPen.hazeOpacity).toBe(0.35);
    expect(chalkPen.hazePadRatio).toBe(0.34);
    expect(chalkPen.microWavelength).toBe(0.014);
    expect(chalkPen.fillStreakStrength).toBe(0.0);
    expect(chalkPen.textGrainStrength).toBe(0.23);

    const markerPen = getAnnotationMaterialConfig('whiteboard').tools.pen;
    expect(markerPen.densityVariation).toBe(0.2);
    expect(markerPen.edgeBreakup).toBe(0.065);
    expect(markerPen.overlapDarken).toBe(0.19);
    expect(markerPen.fillStreakStrength).toBe(0.2);
  });

  it('loads official defaults on fresh install and persists custom settings across reload', () => {
    const fresh = loadDrawingMaterialsFromStorage();
    expect(fresh.parsedOk).toBe(true);
    expect(fresh.chalk).toEqual(OFFICIAL_CHALK_DEFAULTS);
    expect(fresh.marker).toEqual(OFFICIAL_MARKER_DEFAULTS);
    expect(fresh.comparisonMode).toBe('custom');

    // Customize both chalk & marker
    useDrawingMaterialsStore.getState().setChalkParam('grainStrength', 0.72);
    useDrawingMaterialsStore.getState().setChalkParam('textGrainStrength', 0.12);
    useDrawingMaterialsStore.getState().setMarkerParam('densityVariation', 0.28);
    useDrawingMaterialsStore.getState().setMarkerParam('overlapDarken', 0.09);

    // Simulate reload via hydrateFromStorage reading raw localStorage
    const raw = window.localStorage.getItem(DRAWING_MATERIALS_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!);
    expect(parsed.version).toBe(DRAWING_MATERIALS_SCHEMA_VERSION);

    useDrawingMaterialsStore.setState({
      chalk: { ...OFFICIAL_CHALK_DEFAULTS },
      marker: { ...OFFICIAL_MARKER_DEFAULTS },
    });
    useDrawingMaterialsStore.getState().hydrateFromStorage();

    expect(useDrawingMaterialsStore.getState().chalk.grainStrength).toBe(0.72);
    expect(useDrawingMaterialsStore.getState().chalk.textGrainStrength).toBe(0.12);
    expect(useDrawingMaterialsStore.getState().marker.densityVariation).toBe(0.28);
    expect(useDrawingMaterialsStore.getState().marker.overlapDarken).toBe(0.09);
  });

  it('falls back safely for missing values, invalid JSON, wrong schema version, and clamps out-of-range numbers', () => {
    // Missing partial values
    installMockStorage({
      [DRAWING_MATERIALS_STORAGE_KEY]: JSON.stringify({
        version: 1,
        chalk: { grainStrength: 0.62 },
        marker: { edgeBreakup: 0.09 },
      }),
    });
    const partial = loadDrawingMaterialsFromStorage();
    expect(partial.parsedOk).toBe(true);
    expect(partial.chalk.grainStrength).toBe(0.62);
    expect(partial.chalk.baseCoverage).toBe(OFFICIAL_CHALK_DEFAULTS.baseCoverage);
    expect(partial.marker.edgeBreakup).toBe(0.09);
    expect(partial.marker.overlapDarken).toBe(OFFICIAL_MARKER_DEFAULTS.overlapDarken);

    // Out-of-range & non-finite clamping
    expect(
      clampChalkMaterialPrefs({
        grainStrength: 99,
        baseCoverage: -5,
        microWavelength: Number.NaN,
        hazeOpacity: 'bad' as unknown as number,
      })
    ).toEqual({
      ...OFFICIAL_CHALK_DEFAULTS,
      grainStrength: 1,
      baseCoverage: 0.5,
      microWavelength: OFFICIAL_CHALK_DEFAULTS.microWavelength,
      hazeOpacity: OFFICIAL_CHALK_DEFAULTS.hazeOpacity,
    });
    expect(
      clampMarkerMaterialPrefs({
        densityVariation: 4,
        edgeBreakup: -1,
        overlapDarken: Number.POSITIVE_INFINITY,
      })
    ).toEqual({
      ...OFFICIAL_MARKER_DEFAULTS,
      densityVariation: 0.35,
      edgeBreakup: 0,
      overlapDarken: OFFICIAL_MARKER_DEFAULTS.overlapDarken,
    });

    // Corrupted JSON
    installMockStorage({ [DRAWING_MATERIALS_STORAGE_KEY]: '{not valid json' });
    const bad = loadDrawingMaterialsFromStorage();
    expect(bad.parsedOk).toBe(false);
    expect(bad.chalk).toEqual(OFFICIAL_CHALK_DEFAULTS);
    expect(bad.marker).toEqual(OFFICIAL_MARKER_DEFAULTS);

    // Wrong future version
    installMockStorage({
      [DRAWING_MATERIALS_STORAGE_KEY]: JSON.stringify({ version: 99, chalk: { grainStrength: 0.1 } }),
    });
    const wrongVer = loadDrawingMaterialsFromStorage();
    expect(wrongVer.parsedOk).toBe(false);
    expect(wrongVer.chalk).toEqual(OFFICIAL_CHALK_DEFAULTS);

    // Store setter clamps immediately too
    useDrawingMaterialsStore.getState().setChalkParam('grainStrength', 5);
    expect(useDrawingMaterialsStore.getState().chalk.grainStrength).toBe(1);
    useDrawingMaterialsStore.getState().setMarkerParam('edgeBreakup', -2);
    expect(useDrawingMaterialsStore.getState().marker.edgeBreakup).toBe(0);
  });

  it('supports Reset Chalk, Reset Marker, and Reset All without modifying board content', () => {
    const stroke = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#F2F0E6',
      points: [
        { x: -1, y: 0 },
        { x: 1, y: 0 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;

    useDrawingMaterialsStore.getState().setChalkParam('grainStrength', 0.88);
    useDrawingMaterialsStore.getState().setMarkerParam('overlapDarken', 0.36);
    expect(isChalkEqualToDefault(useDrawingMaterialsStore.getState().chalk)).toBe(false);
    expect(isMarkerEqualToDefault(useDrawingMaterialsStore.getState().marker)).toBe(false);

    // Reset Chalk leaves Marker customized
    useDrawingMaterialsStore.getState().resetChalk();
    expect(useDrawingMaterialsStore.getState().chalk).toEqual(OFFICIAL_CHALK_DEFAULTS);
    expect(useDrawingMaterialsStore.getState().marker.overlapDarken).toBe(0.36);

    // Reset Marker leaves Chalk at default
    useDrawingMaterialsStore.getState().setChalkParam('edgeBreakup', 0.3);
    useDrawingMaterialsStore.getState().resetMarker();
    expect(useDrawingMaterialsStore.getState().marker).toEqual(OFFICIAL_MARKER_DEFAULTS);
    expect(useDrawingMaterialsStore.getState().chalk.edgeBreakup).toBe(0.3);

    // Reset All restores both exactly
    useDrawingMaterialsStore.getState().setMarkerParam('fillStreakStrength', 0.31);
    useDrawingMaterialsStore.getState().resetAll();
    expect(useDrawingMaterialsStore.getState().chalk).toEqual(OFFICIAL_CHALK_DEFAULTS);
    expect(useDrawingMaterialsStore.getState().marker).toEqual(OFFICIAL_MARKER_DEFAULTS);
    expect(useDrawingMaterialsStore.getState().comparisonMode).toBe('custom');

    // Drawing content completely untouched
    expect(useDrawingsStore.getState().strokes).toHaveLength(1);
    expect(useDrawingsStore.getState().strokes[0].id).toBe(stroke.id);
  });

  it('implements Default vs Custom comparison and strict chalk/marker independence', () => {
    useDrawingMaterialsStore.getState().setChalkParam('grainStrength', 0.8);
    useDrawingMaterialsStore.getState().setChalkParam('hazePadRatio', 0.5);
    useDrawingMaterialsStore.getState().setChalkParam('textGrainStrength', 0.4);
    useDrawingMaterialsStore.getState().setMarkerParam('densityVariation', 0.32);

    const s = useDrawingMaterialsStore.getState();

    // Comparison mode 'default' always returns undefined (uses official approved defaults)
    expect(
      resolveEffectiveMaterialOverride('chalkboard', s.chalk, s.marker, 'default', 'pen')
    ).toBeUndefined();
    expect(
      resolveEffectiveMaterialOverride('whiteboard', s.chalk, s.marker, 'default', 'pen')
    ).toBeUndefined();
    expect(resolveEffectiveTextGrainOverride('chalkboard', s.chalk, 'default')).toBeUndefined();
    expect(resolveEffectiveHazePadRatio('chalkboard', s.chalk, 'default', 'pen')).toBe(
      OFFICIAL_CHALK_DEFAULTS.hazePadRatio
    );

    // Comparison mode 'custom' isolates chalk to chalkboard & marker to whiteboard
    const chalkOvr = resolveEffectiveMaterialOverride(
      'chalkboard',
      s.chalk,
      s.marker,
      'custom',
      'pen'
    );
    expect(chalkOvr?.grainStrength).toBe(0.8);
    expect(chalkOvr?.densityVariation).toBeUndefined();
    expect(resolveEffectiveTextGrainOverride('chalkboard', s.chalk, 'custom')).toBe(0.4);
    expect(resolveEffectiveHazePadRatio('chalkboard', s.chalk, 'custom', 'pen')).toBe(0.5);

    const markerOvr = resolveEffectiveMaterialOverride(
      'whiteboard',
      s.chalk,
      s.marker,
      'custom',
      'pen'
    );
    expect(markerOvr?.densityVariation).toBe(0.32);
    expect(markerOvr?.grainStrength).toBeUndefined();
    expect(markerOvr?.hazeOpacity).toBeUndefined();
    expect(markerOvr?.hazePadRatio).toBeUndefined();
    expect(markerOvr?.textGrainStrength).toBeUndefined();
    expect(resolveEffectiveTextGrainOverride('whiteboard', s.chalk, 'custom')).toBeUndefined();
    expect(resolveEffectiveHazePadRatio('whiteboard', s.chalk, 'custom', 'pen')).toBe(0);
  });

  it('preserves preferences independently across all board switches & Light/Dark UI themes', () => {
    useDrawingMaterialsStore.getState().setChalkParam('edgeBreakup', 0.27);
    useDrawingMaterialsStore.getState().setMarkerParam('fillStreakStrength', 0.11);

    for (const board of ['whiteboard', 'chalkboard', 'whiteboard'] as const) {
      useBoardStore.getState().setBoardType(board);
      for (const theme of ['dark', 'light'] as const) {
        useThemeStore.getState().setTheme(theme);
        expect(useDrawingMaterialsStore.getState().chalk.edgeBreakup).toBe(0.27);
        expect(useDrawingMaterialsStore.getState().marker.fillStreakStrength).toBe(0.11);
      }
    }
  });

  it('invalidates cache keys cleanly for custom overrides and disposes materials with zero leaks', () => {
    const defMat = acquireAnnotationMaterial('chalkboard', 'pen', '#F2F0E6');
    const customOvr = resolveEffectiveMaterialOverride(
      'chalkboard',
      { ...OFFICIAL_CHALK_DEFAULTS, grainStrength: 0.77 },
      OFFICIAL_MARKER_DEFAULTS,
      'custom',
      'pen'
    );
    const customMat = acquireAnnotationMaterial('chalkboard', 'pen', '#F2F0E6', customOvr);
    expect(customMat.key).not.toBe(defMat.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(2);

    // Acquire-before-release disposal check
    releaseAnnotationMaterial(defMat.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(1);
    releaseAnnotationMaterial(customMat.key);
    expect(getAnnotationMaterialCacheStats().activeMaterials).toBe(0);
    expect(getAnnotationMaterialCacheStats().totalRefs).toBe(0);
    expect(getAnnotationMaterialCacheStats().grainTextureBytes).toBe(0);
  });
});
