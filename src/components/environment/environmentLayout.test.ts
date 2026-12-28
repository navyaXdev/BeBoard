import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOARD_DEPTH,
  type BoardBounds,
  DEFAULT_BOUNDS,
  MAX_BOARD_HEIGHT,
  MAX_BOARD_WIDTH,
  MIN_BOARD_HEIGHT,
  MIN_BOARD_WIDTH,
} from '../../types/board';
import { buildRoomGeometry } from './buildRoomGeometry';
import { computeRoomLayout } from './environmentLayout';
import { getEnvironmentPalette } from './environmentTheme';
import { noopRaycast } from './meshBuilder';
import {
  MAX_ENVIRONMENT_TEXTURES,
  acquireEnvironmentTexture,
  clearEnvironmentTextureCacheForTests,
  getEnvironmentTextureCacheStats,
  releaseEnvironmentTexture,
} from './textures';

const MIN_BOUNDS: BoardBounds = {
  left: -MIN_BOARD_WIDTH / 2,
  right: MIN_BOARD_WIDTH / 2,
  top: MIN_BOARD_HEIGHT / 2,
  bottom: -MIN_BOARD_HEIGHT / 2,
};

const MAX_BOUNDS: BoardBounds = {
  left: -MAX_BOARD_WIDTH / 2,
  right: MAX_BOARD_WIDTH / 2,
  top: MAX_BOARD_HEIGHT / 2,
  bottom: -MAX_BOARD_HEIGHT / 2,
};

describe('Task 05 v2 — Enclosed Detective Case Room', () => {
  it('derives enclosed room dimensions (~2.5x width, ~2x height) with safe furniture grounding & board clearance', () => {
    for (const bounds of [MIN_BOUNDS, DEFAULT_BOUNDS, MAX_BOUNDS]) {
      const layout = computeRoomLayout(bounds);
      const boardW = bounds.right - bounds.left;
      const boardH = bounds.top - bounds.bottom;

      expect(layout.room.width).toBeGreaterThanOrEqual(Math.max(30, boardW * 2.5 - 1e-4));
      expect(layout.room.height).toBeGreaterThanOrEqual(Math.max(15.5, boardH * 2.0 - 1e-4));
      expect(layout.wallZ).toBeLessThan(-BOARD_DEPTH);
      expect(layout.room.backWallZ).toBeGreaterThan(layout.wallZ + 20);

      // Ledge sits strictly below frame bottom
      expect(layout.ledge.y + layout.ledge.h / 2).toBeLessThan(layout.frameOuterBounds.bottom);

      // All 3 filing cabinets sit flush on floorY and strictly left of frameLeft
      expect(layout.cabinets).toHaveLength(3);
      for (const cab of layout.cabinets) {
        expect(Math.abs(cab.y - cab.h / 2 - layout.room.floorY)).toBeLessThan(1e-3);
        expect(cab.x + cab.w / 2).toBeLessThan(layout.frameOuterBounds.left);
        expect(cab.x - cab.w / 2).toBeGreaterThan(layout.room.left);
      }

      // Bookshelf sits flush on floorY and strictly right of frameRight
      expect(Math.abs(layout.bookshelf.y - layout.bookshelf.h / 2 - layout.room.floorY)).toBeLessThan(1e-3);
      expect(layout.bookshelf.x - layout.bookshelf.w / 2).toBeGreaterThan(layout.frameOuterBounds.right);
      expect(layout.bookshelf.x + layout.bookshelf.w / 2).toBeLessThan(layout.room.right);

      // Detective desk stays inside room left zone, clear of board frame
      expect(layout.desk.x - layout.desk.w / 2).toBeGreaterThan(layout.room.left);
      expect(layout.desk.x + layout.desk.w / 2).toBeLessThan(layout.frameOuterBounds.left + 0.5);
      expect(layout.desk.topY).toBeGreaterThan(layout.room.floorY + 3.0);

      // Pendant lamp stays strictly above frame top & below ceiling
      expect(layout.pendant.shadeY - layout.pendant.shadeHeight / 2).toBeGreaterThan(
        layout.frameOuterBounds.top
      );
      expect(layout.pendant.shadeY + layout.pendant.shadeHeight / 2).toBeLessThan(
        layout.room.ceilingY
      );

      // First & third evidence box rest flush on floorY; second stacks cleanly on first
      expect(Math.abs(layout.evidenceBoxes[0].y - layout.evidenceBoxes[0].h / 2 - layout.room.floorY)).toBeLessThan(1e-3);
      expect(Math.abs(layout.evidenceBoxes[2].y - layout.evidenceBoxes[2].h / 2 - layout.room.floorY)).toBeLessThan(1e-3);
      const box0Top = layout.evidenceBoxes[0].y + layout.evidenceBoxes[0].h / 2;
      const box1Bot = layout.evidenceBoxes[1].y - layout.evidenceBoxes[1].h / 2;
      expect(Math.abs(box1Bot - box0Top)).toBeLessThan(1e-3);
    }
  });

  it('tracks asymmetric/off-center board resizing cleanly', () => {
    const offCenter: BoardBounds = { left: -4, right: 16, top: 6, bottom: -3 };
    const layout = computeRoomLayout(offCenter);
    expect(layout.room.centerX).toBeCloseTo(6, 4);
    expect(layout.ledge.x).toBeCloseTo(6, 4);
    expect(layout.rug.x).toBeCloseTo(6, 4);
    expect(layout.pendant.x).toBeCloseTo(6, 4);
  });

  it('keeps built room geometry well within the 60,000 triangle budget across both themes and sizes', () => {
    for (const bounds of [MIN_BOUNDS, DEFAULT_BOUNDS, MAX_BOUNDS]) {
      for (const theme of ['dark', 'light'] as const) {
        const layout = computeRoomLayout(bounds);
        const palette = getEnvironmentPalette(theme);
        const built = buildRoomGeometry(layout, palette);
        try {
          const woodTris = (built.woodGeo.index?.count ?? 0) / 3;
          const propsTris = (built.propsGeo.index?.count ?? 0) / 3;
          const brassTris = (built.brassGeo.index?.count ?? 0) / 3;
          const bookTris = built.books.length * 12;
          const shadowTris = built.shadows.length * 2;
          const glowTris = built.glows.length * 2;
          const totalTris = woodTris + propsTris + brassTris + bookTris + shadowTris + glowTris;

          expect(totalTris).toBeGreaterThan(800);
          expect(totalTris).toBeLessThan(60_000);
          expect(built.books.length).toBeGreaterThan(20);
          expect(built.shadows.length).toBeGreaterThanOrEqual(7);
        } finally {
          built.dispose();
        }
      }
    }
  });

  it('maintains distinct dark noir vs light office palettes and keeps light wall darker than whiteboard', () => {
    const dark = getEnvironmentPalette('dark');
    const light = getEnvironmentPalette('light');
    expect(dark.mainWallBaseHex).not.toBe(light.mainWallBaseHex);
    expect(dark.floorBaseHex).not.toBe(light.floorBaseHex);
    expect(dark.windowSkyBottomHex).not.toBe(light.windowSkyBottomHex);
    expect(dark.pendantConeOpacity).toBeGreaterThan(0);
    expect(light.pendantConeOpacity).toBe(0);
    // Light main wall (#a19d90) must stay clearly darker than whiteboard surface (#EFF1F2)
    expect(parseInt(light.mainWallBaseHex.slice(1, 3), 16)).toBeLessThan(0xc8);
  });

  it('disables raycasting completely via noopRaycast', () => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial());
    mesh.position.set(0, 0, -1);
    mesh.raycast = noopRaycast;
    mesh.updateMatrixWorld();
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0, 0, 5),
      new THREE.Vector3(0, 0, -1)
    );
    expect(raycaster.intersectObject(mesh)).toHaveLength(0);
    mesh.geometry.dispose();
    mesh.material.dispose();
  });

  describe('texture cache budget (<= 12 textures per theme)', () => {
    afterEach(() => {
      clearEnvironmentTextureCacheForTests();
      vi.unstubAllGlobals();
    });

    it('reuses ref-counted textures, stays under 12 active textures per theme, and disposes cleanly', () => {
      vi.stubGlobal('document', {
        createElement: () => ({
          width: 0,
          height: 0,
          getContext: () => null,
        }),
      });

      const keys = [
        'mainWall:dark',
        'sideWall:dark',
        'floor:dark',
        'rug:dark',
        'wood:dark',
        'window:dark',
        'windowStripes:dark',
        'cityMap:dark',
        'clock:dark',
        'contactShadow',
        'glowPool:dark',
      ] as const;

      expect(keys.length).toBeLessThanOrEqual(MAX_ENVIRONMENT_TEXTURES);
      const batch = keys.map((k) => acquireEnvironmentTexture(k));
      expect(getEnvironmentTextureCacheStats().count).toBe(11);

      const again = acquireEnvironmentTexture('mainWall:dark');
      expect(again).toBe(batch[0]);
      const spy = vi.spyOn(again, 'dispose');
      releaseEnvironmentTexture('mainWall:dark');
      expect(spy).not.toHaveBeenCalled();

      keys.forEach((k) => releaseEnvironmentTexture(k));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(getEnvironmentTextureCacheStats().count).toBe(0);
    });
  });
});
