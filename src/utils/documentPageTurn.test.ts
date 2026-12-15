import { describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS, MIN_BOARD_HEIGHT, MIN_BOARD_WIDTH } from '../types/board';
import {
  PAGE_TURN_DURATION_MS,
  PAGE_TURN_WAIT_TIMEOUT_MS,
  beginPureTurn,
  cancelPureTurn,
  computePageTurnClearance,
  computeTurnCurlProgress,
  createPureTurnControllerState,
  easeInOutPageTurn,
  stepPureTurn,
} from './documentPageTurn';

describe('documentPageTurn: easing, state machine, reversibility & readiness wait', () => {
  it('produces monotonic easeInOut curve and exact Next (0->1) / Prev (1->0) reversal', () => {
    let prevNext = -1;
    let prevBack = 2;

    for (let i = 0; i <= 20; i++) {
      const t = i / 20;
      const eased = easeInOutPageTurn(t);
      const fwd = computeTurnCurlProgress(t, 'next');
      const rev = computeTurnCurlProgress(t, 'prev');

      expect(fwd).toBe(eased);
      expect(fwd).toBeGreaterThanOrEqual(prevNext);
      expect(rev).toBeLessThanOrEqual(prevBack);
      expect(fwd + rev).toBeCloseTo(1, 6);

      prevNext = fwd;
      prevBack = rev;
    }

    expect(computeTurnCurlProgress(0, 'next')).toBe(0);
    expect(computeTurnCurlProgress(1, 'next')).toBe(1);
    expect(computeTurnCurlProgress(0, 'prev')).toBe(1);
    expect(computeTurnCurlProgress(1, 'prev')).toBe(0);
  });

  it('waits up to 1000ms if incoming texture is not ready, then starts safely and ignores extra inputs', () => {
    let st = createPureTurnControllerState('next', PAGE_TURN_DURATION_MS, PAGE_TURN_WAIT_TIMEOUT_MS);

    // Start when textures are NOT ready
    st = beginPureTurn(st, 'next', 1000, false, false);
    expect(st.phase).toBe('waiting');
    expect(st.progress).toBe(0);

    // Extra click while waiting is ignored safely
    const extraClick = beginPureTurn(st, 'next', 1200, false, false);
    expect(extraClick).toBe(st);

    // At 900ms wait: still waiting cleanly
    st = stepPureTurn(st, 1900, false);
    expect(st.phase).toBe('waiting');

    // At 1000ms timeout even without ready texture: enters turning phase cleanly (uses placeholder)
    st = stepPureTurn(st, 2000, false);
    expect(st.phase).toBe('turning');
    expect(st.turnStartMs).toBe(2000);

    // Step midway -> monotonic partial turn
    st = stepPureTurn(st, 2000 + PAGE_TURN_DURATION_MS * 0.5, true);
    expect(st.phase).toBe('turning');
    expect(st.progress).toBeCloseTo(0.5, 2);

    // Step end -> finishes cleanly
    st = stepPureTurn(st, 2000 + PAGE_TURN_DURATION_MS, true);
    expect(st.phase).toBe('done');
    expect(st.progress).toBe(1);
  });

  it('supports prefers-reduced-motion instant swap and clean cancellation on interrupt/unmount', () => {
    const instant = beginPureTurn(
      createPureTurnControllerState('next'),
      'next',
      500,
      true,
      true
    );
    expect(instant.phase).toBe('done');
    expect(instant.progress).toBe(1);

    const active = beginPureTurn(
      createPureTurnControllerState('prev'),
      'prev',
      500,
      true,
      false
    );
    expect(active.phase).toBe('turning');
    const cancelled = cancelPureTurn(active);
    expect(cancelled.phase).toBe('idle');
    expect(cancelled.progress).toBe(1);
  });
});

describe('documentPageTurn: conservative 3D swept footprint & hinge selection', () => {
  it('uses top calendar hinge in open center with swept footprint strictly inside board bounds', () => {
    const clr = computePageTurnClearance({
      stackId: 's1',
      x: 0,
      y: -0.5,
      stackZ: 0.02,
      width: 3.0,
      height: 4.2,
      rotation: 0.02,
      bounds: DEFAULT_BOUNDS, // 16 x 9 -> top = 4.5, left = -8
    });

    expect(clr.mode).toBe('top');
    expect(clr.shaderHingeMode).toBe(0);
    expect(clr.maxSwingOut).toBeGreaterThan(0);
    expect(clr.sweptWorldBox.maxY).toBeLessThanOrEqual(DEFAULT_BOUNDS.top - 0.14);
    expect(clr.sweptWorldBox.minY).toBeGreaterThanOrEqual(DEFAULT_BOUNDS.bottom + 0.05);
    expect(clr.sweptWorldBox.minZ).toBeGreaterThan(0.02);
  });

  it('switches to left sideways hinge when stack sits right at the top board edge', () => {
    // Centered horizontally at x = 0, pushed right up against bounds.top = 4.5
    const clr = computePageTurnClearance({
      stackId: 's-top',
      x: 0,
      y: 2.15,
      stackZ: 0.02,
      width: 3.0,
      height: 4.2,
      rotation: 0,
      bounds: DEFAULT_BOUNDS, // top edge of doc = 4.25 -> freeTop <= 0.11 < threshold!
    });

    expect(clr.mode).toBe('left');
    expect(clr.shaderHingeMode).toBe(1);
    expect(clr.sweptWorldBox.minX).toBeGreaterThanOrEqual(DEFAULT_BOUNDS.left + 0.14);
    expect(clr.sweptWorldBox.maxY).toBeLessThanOrEqual(DEFAULT_BOUNDS.top - 0.05);
  });

  it('falls back to in-footprint compact roll in top-left corner and avoids nearby notes/ropes', () => {
    // Top-left corner on a small 8x5 board
    const smallBounds = {
      left: -MIN_BOARD_WIDTH / 2,
      right: MIN_BOARD_WIDTH / 2,
      top: MIN_BOARD_HEIGHT / 2,
      bottom: -MIN_BOARD_HEIGHT / 2,
    };

    const cornerClr = computePageTurnClearance({
      stackId: 's-corner',
      x: -2.5,
      y: 0.65,
      stackZ: 0.02,
      width: 2.6,
      height: 3.4,
      rotation: 0,
      bounds: smallBounds,
    });

    // Neither top nor left has extra exterior margin -> compact mode with 0 exterior overhang!
    expect(cornerClr.mode).toBe('compact');
    expect(cornerClr.maxSwingOut).toBe(0);
    expect(cornerClr.sweptWorldBox.minX).toBeGreaterThanOrEqual(smallBounds.left + 0.05);
    expect(cornerClr.sweptWorldBox.maxY).toBeLessThanOrEqual(smallBounds.top - 0.05);

    // Adjacent note directly above stack + rope on left trims freeTop and freeLeft cleanly
    const crowdedClr = computePageTurnClearance({
      stackId: 's-crowded',
      x: 0,
      y: 0,
      stackZ: 0.02,
      width: 3.0,
      height: 4.0,
      rotation: 0,
      bounds: DEFAULT_BOUNDS,
      obstacles: [
        { id: 'note-above', minX: -1.2, maxX: 1.2, minY: 2.05, maxY: 4.4 },
      ],
      ropes: [
        { fromId: 'a', toId: 'b', ax: -1.6, ay: -2, bx: -1.6, by: 2, maxZ: 0.15 },
      ],
    });

    expect(crowdedClr.mode).toBe('compact');
    expect(crowdedClr.maxSwingOut).toBe(0);
  });

  it('disables turning safely if bounds are smaller than the stack instead of silently clipping', () => {
    const tinyCorrupt = { left: -1, right: 1, top: 1, bottom: -1 };
    const clr = computePageTurnClearance({
      stackId: 's-oob',
      x: 0,
      y: 0,
      stackZ: 0.02,
      width: 3.0,
      height: 4.2,
      rotation: 0,
      bounds: tinyCorrupt,
    });
    expect(clr.mode).toBe('none');
  });
});
