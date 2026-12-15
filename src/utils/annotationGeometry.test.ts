import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import type { ArrowAnnotation, ShapeAnnotation, TextAnnotation } from '../types/drawing';
import {
  buildArrowGeometry,
  buildShapeFillGeometry,
  buildShapeOutlineGeometry,
  clampShapeEndpointsToBoard,
  clampTextBoxRectToBoard,
  moveAnnotationWithinBounds,
  resizeAnnotationWithHandle,
} from './annotationGeometry';
import { hitTestAnnotationHandle, pickTopAnnotation } from './annotationHitTest';
import {
  acquireTextBoxTexture,
  clearTextBoxTextureCacheForTests,
  getTextBoxTextureRefCount,
  releaseTextBoxTexture,
  wrapTextBoxLines,
} from './textBoxTextures';

describe('annotationGeometry & annotationHitTest & textBoxTextures', () => {
  it('clamps shapes including aspect-locked circles inside all board bounds', () => {
    const circle = clampShapeEndpointsToBoard(
      'circle',
      9.5,
      5.5,
      14,
      10,
      DEFAULT_BOUNDS,
      0.06
    );
    expect(Math.abs(circle.x2 - circle.x1)).toBeCloseTo(
      Math.abs(circle.y2 - circle.y1),
      5
    );
    expect(circle.x2).toBeLessThanOrEqual(DEFAULT_BOUNDS.right);
    expect(circle.y2).toBeLessThanOrEqual(DEFAULT_BOUNDS.top);

    const rect = clampShapeEndpointsToBoard(
      'rect',
      -20,
      -20,
      20,
      20,
      DEFAULT_BOUNDS,
      0.06
    );
    expect(rect.x1).toBeGreaterThan(DEFAULT_BOUNDS.left);
    expect(rect.x2).toBeLessThan(DEFAULT_BOUNDS.right);
    expect(rect.y1).toBeGreaterThan(DEFAULT_BOUNDS.bottom);
    expect(rect.y2).toBeLessThan(DEFAULT_BOUNDS.top);
  });

  it('builds finite +Z-normal outline & fill geometries for every supported shape type', () => {
    const shapes: ShapeAnnotation['shape'][] = [
      'rect',
      'circle',
      'ellipse',
      'line',
      'star',
      'triangle',
      'diamond',
    ];

    for (const s of shapes) {
      const ann: ShapeAnnotation = {
        id: `s-${s}`,
        kind: 'shape',
        shape: s,
        x1: -1.5,
        y1: -1.0,
        x2: 1.5,
        y2: 1.0,
        strokeColor: '#E6B84C',
        strokeWidth: 0.06,
        fillColor: s === 'line' ? null : '#5A94CC',
        opacity: 0.96,
        createdAt: 1000,
      };
      const outGeom = buildShapeOutlineGeometry(ann);
      const pos = outGeom.getAttribute('position') as THREE.BufferAttribute;
      const norm = outGeom.getAttribute('normal') as THREE.BufferAttribute;
      expect(pos.count).toBeGreaterThan(0);
      expect(norm.getZ(0)).toBe(1);
      outGeom.dispose();

      const fillGeom = buildShapeFillGeometry(ann);
      if (s === 'line') {
        expect(fillGeom).toBeNull();
      } else {
        expect(fillGeom).not.toBeNull();
        expect(fillGeom!.getAttribute('position').count).toBeGreaterThanOrEqual(3);
        fillGeom!.dispose();
      }
    }
  });

  it('builds proportional filled and open arrows and supports move + endpoint handle adjustment', () => {
    const arrow: ArrowAnnotation = {
      id: 'arr-1',
      kind: 'arrow',
      x1: -2,
      y1: -1,
      x2: 2,
      y2: 1.5,
      color: '#D95B4E',
      strokeWidth: 0.06,
      headStyle: 'filled',
      opacity: 0.96,
      createdAt: 1000,
    };

    const gFilled = buildArrowGeometry(arrow);
    expect(gFilled.getAttribute('position').count).toBeGreaterThan(6);
    gFilled.dispose();

    const gOpen = buildArrowGeometry({ ...arrow, headStyle: 'open' });
    expect(gOpen.getAttribute('position').count).toBeGreaterThan(6);
    gOpen.dispose();

    // Hit-test endpoint handle and arrow shaft
    expect(hitTestAnnotationHandle(arrow, 2.02, 1.48, 0.2)).toBe('end');
    expect(hitTestAnnotationHandle(arrow, -2.01, -0.99, 0.2)).toBe('start');
    expect(pickTopAnnotation([arrow], 0, 0.25, 0.2)?.id).toBe('arr-1');

    // Adjust end point & move inside bounds
    const resized = resizeAnnotationWithHandle(arrow, 'end', 3.5, 2.0, DEFAULT_BOUNDS);
    expect(resized.x2).toBeCloseTo(3.5, 5);
    expect(resized.y2).toBeCloseTo(2.0, 5);
    expect(resized.x1).toBe(-2);

    const moved = moveAnnotationWithinBounds(resized, 50, 0, DEFAULT_BOUNDS);
    expect(moved.x2).toBeLessThan(DEFAULT_BOUNDS.right);
  });

  it('clamps TextBox bounds cleanly, wraps multiline text, and ref-counts CanvasTextures safely', () => {
    const clampedBox = clampTextBoxRectToBoard(999, -999, 3, 1.2, DEFAULT_BOUNDS);
    expect(clampedBox.x + clampedBox.width / 2).toBeLessThan(DEFAULT_BOUNDS.right);
    expect(clampedBox.y - clampedBox.height / 2).toBeGreaterThan(DEFAULT_BOUNDS.bottom);

    const lines = wrapTextBoxLines(
      'Alpha beta gamma delta\nNext line',
      60,
      (s) => s.length * 8
    );
    expect(lines.length).toBeGreaterThanOrEqual(3);

    const disposeSpy = vi.fn();
    (globalThis as Record<string, unknown>).document = {
      createElement: () => ({
        width: 256,
        height: 128,
        getContext: () => ({
          clearRect: () => {},
          save: () => {},
          restore: () => {},
          beginPath: () => {},
          rect: () => {},
          roundRect: () => {},
          fill: () => {},
          stroke: () => {},
          clip: () => {},
          fillRect: () => {},
          strokeRect: () => {},
          fillText: () => {},
          measureText: (s: string) => ({ width: s.length * 10 }),
        }),
      }),
    };

    clearTextBoxTextureCacheForTests();
    const tb: TextAnnotation = {
      id: 'tb-1',
      kind: 'textbox',
      x: 0,
      y: 0,
      width: 3,
      height: 1.2,
      text: 'Hello Board',
      fontSize: 'm',
      fontFamily: 'caveat',
      color: '#231C16',
      bold: false,
      italic: false,
      align: 'left',
      bgStyle: 'paper',
      opacity: 1,
      createdAt: 1000,
    };

    const a = acquireTextBoxTexture(tb);
    const b = acquireTextBoxTexture(tb);
    expect(a.texture).not.toBeNull();
    expect(a.texture).toBe(b.texture);
    expect(getTextBoxTextureRefCount(a.key)).toBe(2);

    const origDispose = a.texture!.dispose.bind(a.texture!);
    a.texture!.dispose = () => {
      disposeSpy();
      origDispose();
    };

    releaseTextBoxTexture(a.key);
    expect(disposeSpy).not.toHaveBeenCalled();
    releaseTextBoxTexture(b.key);
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    delete (globalThis as Record<string, unknown>).document;
  });
});
