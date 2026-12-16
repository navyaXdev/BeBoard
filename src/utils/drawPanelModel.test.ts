import { describe, expect, it } from 'vitest';
import type { ArrowAnnotation, ShapeAnnotation, TextAnnotation } from '../types/drawing';
import {
  buildPropertiesPanelSnapshot,
  computeClampedFloatingRect,
  computeDockOverflowLayout,
} from './drawPanelModel';

const DEFAULT_TEST_DEFAULTS = {
  activeColor: '#F2F0E6',
  activeFillColor: null,
  activeSize: 0.058,
  activeOpacity: 0.96,
  arrowRouteStyle: 'straight' as const,
  arrowLineStyle: 'solid' as const,
  arrowStartHead: 'none' as const,
  arrowEndHead: 'filled' as const,
  textFontFamily: 'caveat' as const,
  textSizePreset: 'm' as const,
  textBold: false,
  textItalic: false,
  textAlign: 'left' as const,
  textBgStyle: 'paper' as const,
  activeBrush: 'chalk' as const,
};

describe('drawPanelModel — Dock overflow, panel sections, mixed values & viewport clamp', () => {
  it('computes priority overflow cleanly across 375, 768, 800, 1024, 1280 and 1920 px without overlapping dossier tab', () => {
    const w1920 = computeDockOverflowLayout({ viewportWidth: 1920 });
    expect(w1920.isMobile).toBe(false);
    expect(w1920.moreTools).toEqual(['circle', 'triangle', 'star']);
    expect(w1920.dockLeft).toBeGreaterThanOrEqual(216);

    const w1280 = computeDockOverflowLayout({ viewportWidth: 1280 });
    expect(w1280.moreTools).toEqual(['circle', 'triangle', 'star']);
    expect(w1280.dockLeft).toBeGreaterThanOrEqual(216);

    const w1024 = computeDockOverflowLayout({ viewportWidth: 1024 });
    expect(w1024.dockLeft).toBeGreaterThanOrEqual(216);
    expect(w1024.maxDockWidth).toBeLessThanOrEqual(1024 - 216 - 12);

    const w800 = computeDockOverflowLayout({ viewportWidth: 800 });
    expect(w800.dockLeft).toBeGreaterThanOrEqual(216);
    expect(w800.visibleTools).not.toContain('eyedropper');
    expect(w800.visibleTools).not.toContain('line');
    expect(w800.visibleTools).not.toContain('diamond');
    expect(w800.moreTools).toContain('eyedropper');
    expect(w800.moreTools).toContain('line');
    expect(w800.moreTools).toContain('diamond');

    const w768 = computeDockOverflowLayout({ viewportWidth: 768 });
    expect(w768.dockLeft).toBeGreaterThanOrEqual(216);
    expect(w768.visibleTools).not.toContain('ellipse');
    expect(w768.moreTools).toContain('ellipse');

    const w375 = computeDockOverflowLayout({ viewportWidth: 375 });
    expect(w375.isMobile).toBe(true);
    expect(w375.buttonSizePx).toBeGreaterThanOrEqual(44);
    expect(w375.dockTop).toBeGreaterThanOrEqual(84); // clears dossier tab below on mobile
    expect(w375.maxDockWidth).toBe(351);
  });

  it('shows only real schema sections per active tool with zero dead controls', () => {
    const rectSnap = buildPropertiesPanelSnapshot({
      activeTool: 'rect',
      selectedItems: [],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(rectSnap.sections).toEqual([
      'strokeColor',
      'fillColor',
      'strokeWidth',
      'opacity',
    ]);

    const lineSnap = buildPropertiesPanelSnapshot({
      activeTool: 'line',
      selectedItems: [],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(lineSnap.sections).toEqual(['strokeColor', 'strokeWidth', 'opacity']);

    const arrowSnap = buildPropertiesPanelSnapshot({
      activeTool: 'arrow',
      selectedItems: [],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(arrowSnap.sections).toEqual([
      'strokeColor',
      'strokeWidth',
      'opacity',
      'arrowStyle',
    ]);

    const drawSnap = buildPropertiesPanelSnapshot({
      activeTool: 'chalk',
      selectedItems: [],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(drawSnap.sections).toEqual([
      'strokeColor',
      'strokeWidth',
      'opacity',
      'brush',
    ]);

    const textSnap = buildPropertiesPanelSnapshot({
      activeTool: 'textbox',
      selectedItems: [],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(textSnap.sections).toEqual(['text']);

    const eraserSnap = buildPropertiesPanelSnapshot({
      activeTool: 'eraser',
      selectedItems: [],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(eraserSnap.sections).toEqual(['eraserSize']);
  });

  it('computes common properties and Mixed markers cleanly across multi-selection', () => {
    const rectA: ShapeAnnotation = {
      id: 'r1',
      kind: 'shape',
      shape: 'rect',
      x1: -1,
      y1: -1,
      x2: 1,
      y2: 1,
      strokeColor: '#F2F0E6',
      strokeWidth: 0.058,
      fillColor: '#F6D860',
      opacity: 0.75,
      createdAt: 1,
    };
    const rectB: ShapeAnnotation = {
      id: 'r2',
      kind: 'shape',
      shape: 'rect',
      x1: 2,
      y1: -1,
      x2: 4,
      y2: 1,
      strokeColor: '#8EC9F2',
      strokeWidth: 0.058,
      fillColor: null,
      opacity: 0.75,
      createdAt: 2,
    };
    const textC: TextAnnotation = {
      id: 't1',
      kind: 'textbox',
      x: 0,
      y: 2,
      width: 3,
      height: 1,
      text: 'Note',
      fontSize: 'm',
      fontFamily: 'caveat',
      color: '#F2F0E6',
      bold: false,
      italic: false,
      align: 'left',
      bgStyle: 'paper',
      opacity: 1,
      createdAt: 3,
    };
    const arrowD: ArrowAnnotation = {
      id: 'a1',
      kind: 'arrow',
      x1: 0,
      y1: 0,
      x2: 2,
      y2: 2,
      color: '#F2F0E6',
      strokeWidth: 0.11,
      headStyle: 'filled',
      opacity: 0.75,
      createdAt: 4,
    };

    // Two rectangles: shared width/opacity, differing stroke/fill -> Mixed
    const twoRects = buildPropertiesPanelSnapshot({
      activeTool: 'select',
      selectedItems: [rectA, rectB],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(twoRects.isMultiSelect).toBe(true);
    expect(twoRects.sections).toEqual([
      'strokeColor',
      'fillColor',
      'strokeWidth',
      'opacity',
      'layers',
      'actions',
    ]);
    expect(twoRects.strokeColor).toEqual({ value: null, isMixed: true });
    expect(twoRects.fillColor).toEqual({ value: null, isMixed: true });
    expect(twoRects.strokeWidth).toEqual({ value: 0.058, isMixed: false });
    expect(twoRects.opacity).toEqual({ value: 0.75, isMixed: false });

    // Mixed rect + arrow: common strokeColor/strokeWidth/opacity (no fillColor, no arrowStyle)
    const rectPlusArrow = buildPropertiesPanelSnapshot({
      activeTool: 'select',
      selectedItems: [rectA, arrowD],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(rectPlusArrow.sections).toEqual([
      'strokeColor',
      'strokeWidth',
      'opacity',
      'layers',
      'actions',
    ]);
    expect(rectPlusArrow.strokeColor).toEqual({ value: '#F2F0E6', isMixed: false });
    expect(rectPlusArrow.strokeWidth).toEqual({ value: null, isMixed: true });

    // Mixed rect + textbox: only opacity, layers, actions are common
    const rectPlusText = buildPropertiesPanelSnapshot({
      activeTool: 'select',
      selectedItems: [rectA, textC],
      editingTextBoxId: null,
      defaults: DEFAULT_TEST_DEFAULTS,
    });
    expect(rectPlusText.sections).toEqual(['opacity', 'layers', 'actions']);
    expect(rectPlusText.opacity).toEqual({ value: null, isMixed: true });
  });

  it('clamps floating popovers and mini-bars strictly inside 12px safe viewport margins across all sizes', () => {
    const desktop = computeClampedFloatingRect({
      viewportWidth: 1920,
      viewportHeight: 1080,
      boxWidth: 360,
      boxHeight: 310,
      anchorRect: { left: 1210, width: 82, top: 992, bottom: 1036 },
      preferPlacement: 'above',
      margin: 12,
      gap: 12,
    });
    expect(desktop.placement).toBe('above');
    expect(desktop.bottom).toBe(1080 - (992 - 12));
    expect(desktop.left).toBe(1210 + 41 - 180);

    const mobile375 = computeClampedFloatingRect({
      viewportWidth: 375,
      viewportHeight: 812,
      boxWidth: 351,
      boxHeight: 320,
      anchorRect: { left: 290, width: 42, top: 742, bottom: 784 },
      preferPlacement: 'above',
      margin: 12,
      gap: 12,
    });
    expect(mobile375.left).toBe(12);
    expect(mobile375.placement).toBe('above');

    const tinyHeight = computeClampedFloatingRect({
      viewportWidth: 375,
      viewportHeight: 160,
      boxWidth: 351,
      boxHeight: 320,
      anchorRect: { left: 240, width: 42, top: 96, bottom: 148 },
      preferPlacement: 'above',
      margin: 12,
      gap: 12,
    });
    expect(tinyHeight.placement).toBe('above');
    expect(tinyHeight.maxHeight).toBe(72); // never forces minHeight overflow
    expect(160 - (tinyHeight.bottom ?? 0) - tinyHeight.maxHeight).toBeGreaterThanOrEqual(
      12
    );

    const flipBelow = computeClampedFloatingRect({
      viewportWidth: 1366,
      viewportHeight: 768,
      boxWidth: 220,
      boxHeight: 180,
      anchorRect: { left: 600, width: 100, top: 16, bottom: 60 },
      preferPlacement: 'above',
      margin: 12,
      gap: 12,
    });
    expect(flipBelow.placement).toBe('below');
    expect(flipBelow.top).toBe(72);
  });
});
