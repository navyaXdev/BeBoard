import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useArrowsStore } from '../store/useArrowsStore';
import { useBoardStore } from '../store/useBoardStore';
import { useCameraStore } from '../store/useCameraStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { useThemeStore } from '../store/useThemeStore';
import type { BoardType } from '../types/board';
import { DEFAULT_BOUNDS } from '../types/board';
import type { AppTheme } from '../types/theme';
import {
  CHALK_PALETTE,
  MARKER_PALETTE,
  getAnnotationMaterialConfig,
} from './annotationMaterialConfig';
import {
  acquireAnnotationFillMaterial,
  acquireAnnotationMaterial,
  clearAnnotationMaterialCacheForTests,
  getAnnotationMaterialCacheStats,
  releaseAnnotationMaterial,
} from './annotationMaterialFactory';
import { buildStaticStrokeGeometry } from './strokeGeometry';

function installMockStorage() {
  const map = new Map<string, string>();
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
}

describe('Task 04 Stage 3 — Board Switch, Theme Matrix, Defaults & Scale', () => {
  beforeEach(() => {
    installMockStorage();
    clearAnnotationMaterialCacheForTests();
    useBoardStore.setState({ boardType: 'chalkboard', bounds: { ...DEFAULT_BOUNDS } });
    useThemeStore.setState({ theme: 'light' });
    useCameraStore.setState({ activePreset: 'angled' });
    useDrawingsStore.setState({
      strokes: [],
      selectedStrokeId: null,
      past: [],
      future: [],
    });
    useShapesStore.setState({ shapes: [], selectedShapeId: null });
    useArrowsStore.setState({ arrows: [], selectedArrowId: null });
    useTextBoxesStore.setState({ textBoxes: [], selectedTextBoxId: null });
  });

  it('preserves all annotation data, selections, undo stacks, bounds & camera across bidirectional board switches', () => {
    const stroke = useDrawingsStore.getState().commitStroke({
      tool: 'pen',
      color: '#F2F0E6',
      thickness: 0.08,
      points: [
        { x: -2, y: 0 },
        { x: 0, y: 0.5 },
        { x: 2, y: -0.2 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;
    useDrawingsStore.getState().selectStroke(stroke.id);

    const shape = useShapesStore.getState().createBuiltInShape('rectangle', -1, 1, DEFAULT_BOUNDS)!;
    const arrow = useArrowsStore.getState().createSimpleArrow(
      'straight',
      { x: -3, y: -1 },
      { x: 3, y: -1 },
      DEFAULT_BOUNDS
    )!;
    const tb = useTextBoxesStore.getState().createTextBoxAt(0, 2, DEFAULT_BOUNDS)!;
    useTextBoxesStore.getState().finishEditing(tb.id, 'Board switch persistence');

    const snapshotBefore = {
      strokes: JSON.parse(JSON.stringify(useDrawingsStore.getState().strokes)),
      selectedStrokeId: useDrawingsStore.getState().selectedStrokeId,
      pastLen: useDrawingsStore.getState().past.length,
      shapes: JSON.parse(JSON.stringify(useShapesStore.getState().shapes)),
      arrows: JSON.parse(JSON.stringify(useArrowsStore.getState().arrows)),
      textBoxes: JSON.parse(JSON.stringify(useTextBoxesStore.getState().textBoxes)),
      bounds: { ...useBoardStore.getState().bounds },
      cameraPreset: useCameraStore.getState().activePreset,
    };

    expect(shape).toBeTruthy();
    expect(arrow).toBeTruthy();

    // Perform 3 full bidirectional switches chalkboard -> whiteboard -> chalkboard
    let activeKey: string | null = acquireAnnotationMaterial('chalkboard', 'pen', stroke.color).key;
    let activeFillKey: string | null = acquireAnnotationFillMaterial('chalkboard', '#8EC9F2').key;

    const sequence: BoardType[] = [
      'whiteboard',
      'chalkboard',
      'whiteboard',
      'chalkboard',
      'whiteboard',
      'chalkboard',
    ];
    for (const nextBoard of sequence) {
      useBoardStore.getState().setBoardType(nextBoard);
      expect(useBoardStore.getState().boardType).toBe(nextBoard);

      // Simulate acquire-before-release swap across board switch
      const nextMat = acquireAnnotationMaterial(nextBoard, 'pen', stroke.color);
      const nextFill = acquireAnnotationFillMaterial(nextBoard, '#8EC9F2');
      expect(nextMat.material.userData.isChalk).toBe(nextBoard === 'chalkboard');
      expect(nextFill.material.userData.isChalk).toBe(nextBoard === 'chalkboard');
      releaseAnnotationMaterial(activeKey);
      releaseAnnotationMaterial(activeFillKey);
      activeKey = nextMat.key;
      activeFillKey = nextFill.key;
    }

    // Verify all data, selections, undo stack, bounds & camera are byte-identical
    expect(useDrawingsStore.getState().strokes).toEqual(snapshotBefore.strokes);
    expect(useDrawingsStore.getState().selectedStrokeId).toBe(snapshotBefore.selectedStrokeId);
    expect(useDrawingsStore.getState().past.length).toBe(snapshotBefore.pastLen);
    expect(useShapesStore.getState().shapes).toEqual(snapshotBefore.shapes);
    expect(useArrowsStore.getState().arrows).toEqual(snapshotBefore.arrows);
    expect(useTextBoxesStore.getState().textBoxes).toEqual(snapshotBefore.textBoxes);
    expect(useBoardStore.getState().bounds).toEqual(snapshotBefore.bounds);
    expect(useCameraStore.getState().activePreset).toBe(snapshotBefore.cameraPreset);

    // Zero leaked materials after teardown
    releaseAnnotationMaterial(activeKey);
    releaseAnnotationMaterial(activeFillKey);
    const stats = getAnnotationMaterialCacheStats();
    expect(stats.activeMaterials).toBe(0);
    expect(stats.totalRefs).toBe(0);
    expect(stats.grainTextureBytes).toBe(0);
  });

  it('keeps boardType and UI theme strictly independent across all 4 board x theme combinations', () => {
    const combos: Array<[BoardType, AppTheme]> = [
      ['chalkboard', 'light'],
      ['chalkboard', 'dark'],
      ['whiteboard', 'light'],
      ['whiteboard', 'dark'],
    ];

    const baselineChalk = getAnnotationMaterialConfig('chalkboard');
    const baselineWhite = getAnnotationMaterialConfig('whiteboard');

    for (const [board, theme] of combos) {
      useBoardStore.getState().setBoardType(board);
      useThemeStore.getState().setTheme(theme);

      expect(useBoardStore.getState().boardType).toBe(board);
      expect(useThemeStore.getState().theme).toBe(theme);

      const cfg = getAnnotationMaterialConfig(useBoardStore.getState().boardType);
      expect(cfg).toEqual(board === 'chalkboard' ? baselineChalk : baselineWhite);
      expect(cfg.rendererKind).toBe(board === 'chalkboard' ? 'chalk' : 'marker');
    }

    // Toggling theme never touches boardType
    useBoardStore.getState().setBoardType('whiteboard');
    useThemeStore.getState().toggleTheme();
    expect(useBoardStore.getState().boardType).toBe('whiteboard');

    // Switching boardType never touches theme
    const themeBefore = useThemeStore.getState().theme;
    useBoardStore.getState().setBoardType('chalkboard');
    expect(useThemeStore.getState().theme).toBe(themeBefore);
  });

  it('applies approved Stage 3 production defaults while preserving #C2590A orange marker', () => {
    const chalk = getAnnotationMaterialConfig('chalkboard');
    const marker = getAnnotationMaterialConfig('whiteboard');

    expect(chalk.tools.pen.grainStrength).toBe(0.34);
    expect(chalk.tools.pen.baseCoverage).toBe(1.0);
    expect(chalk.tools.pen.edgeBreakup).toBe(0.16);
    expect(chalk.tools.pen.hazeOpacity).toBe(0.35);
    expect(chalk.tools.pen.hazePadRatio).toBe(0.34);
    expect(chalk.tools.pen.microWavelength).toBe(0.014);
    expect(chalk.tools.pen.fillStreakStrength).toBe(0.0);
    expect(chalk.tools.pen.textGrainStrength).toBe(0.23);

    expect(marker.tools.pen.densityVariation).toBe(0.2);
    expect(marker.tools.pen.edgeBreakup).toBe(0.065);
    expect(marker.tools.pen.overlapDarken).toBe(0.19);
    expect(marker.tools.pen.fillStreakStrength).toBe(0.2);
    expect(marker.palette[4].hex).toBe('#C2590A');
  });

  it('scales cleanly to 500 and 2000 strokes with shared materials and zero leaks', () => {
    const makeTypicalPoints = (idx: number) =>
      Array.from({ length: 20 }, (_, i) => ({
        x: -6 + (idx % 20) * 0.5 + i * 0.08,
        y: -3.5 + (Math.floor(idx / 20) % 14) * 0.45 + Math.sin(i * 0.4 + idx) * 0.12,
      }));

    for (const count of [500, 2000] as const) {
      clearAnnotationMaterialCacheForTests();
      const boardType: BoardType = count === 500 ? 'chalkboard' : 'whiteboard';
      const palette = boardType === 'chalkboard' ? CHALK_PALETTE : MARKER_PALETTE;
      const matKeys: string[] = [];
      let totalTris = 0;
      let totalVerts = 0;

      const t0 = performance.now();
      for (let i = 0; i < count; i++) {
        const tool = i % 2 === 0 ? 'pen' : 'sketch';
        const color = palette[i % palette.length].hex;
        const g = buildStaticStrokeGeometry(makeTypicalPoints(i), 0.075, {
          tool,
          smoothing: tool === 'sketch' ? 0.78 : 0.45,
          grainSeed: i * 1.37,
          hazePadRatio: boardType === 'chalkboard' ? 0.34 : 0,
        });
        const idxAttr = g.getIndex();
        const posAttr = g.getAttribute('position');
        totalTris += idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
        totalVerts += posAttr.count;
        g.dispose();

        matKeys.push(acquireAnnotationMaterial(boardType, tool, color).key);
      }
      const elapsedMs = performance.now() - t0;
      const peakStats = getAnnotationMaterialCacheStats();

      console.log(
        `PERF ${count} strokes (${boardType}): build=${elapsedMs.toFixed(1)}ms tris=${totalTris} avgTris=${(totalTris / count).toFixed(1)} verts=${totalVerts} activeMats=${peakStats.activeMaterials} totalRefs=${peakStats.totalRefs} grainTex=${peakStats.grainTextureBytes}B`
      );

      // Strictly bounded shared material instances (<= 6 palette colors * 2 tools = 12)
      expect(peakStats.activeMaterials).toBeLessThanOrEqual(12);
      expect(peakStats.totalRefs).toBe(count);
      expect(peakStats.grainTextureBytes).toBe(0);

      for (const k of matKeys) releaseAnnotationMaterial(k);
      const afterStats = getAnnotationMaterialCacheStats();
      expect(afterStats.activeMaterials).toBe(0);
      expect(afterStats.totalRefs).toBe(0);
    }
  });
});
