import type { BoardBounds } from '../types/board';

export const PAGE_TURN_DURATION_MS = 780;
export const PAGE_TURN_WAIT_TIMEOUT_MS = 1000;
export const SHEET_PHYSICAL_THICKNESS = 0.008;
export const TURN_SAFETY_MARGIN = 0.08;
export const TURN_BOARD_FRAME_SAFE_MARGIN = 0.14;
export const TURN_BASE_Z_LIFT = 0.008;

export type PageTurnHingeMode = 'top' | 'left' | 'compact' | 'none';

export interface TurnObstacleBox {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface TurnRopeSegment {
  fromId: string;
  toId: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  maxZ: number;
}

export interface PageTurnClearanceResult {
  mode: PageTurnHingeMode;
  shaderHingeMode: 0 | 1; // 0 = top-bound (top/compact), 1 = left-bound
  radius: number;
  maxSwingOut: number;
  hingeInset: number;
  freeTop: number;
  freeLeft: number;
  sweptWorldBox: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
}

/**
 * Smooth cubic ease-in-out curve on [0, 1] for physical page turning.
 */
export function easeInOutPageTurn(t: number): number {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Maps normalized time `rawT in [0, 1]` to monotonic curl parameter:
 * - 'next': 0 -> 1 (lifts outgoing page away)
 * - 'prev': 1 -> 0 (curls returning page back onto stack)
 */
export function computeTurnCurlProgress(
  rawT: number,
  direction: 'next' | 'prev'
): number {
  const eased = easeInOutPageTurn(rawT);
  return direction === 'prev' ? 1 - eased : eased;
}

/**
 * Computes conservative local bounding box extents for a rotated rectangle centered at (0, 0).
 */
export function getRotatedRectWorldBox(
  cx: number,
  cy: number,
  width: number,
  height: number,
  rotation: number
): { minX: number; maxX: number; minY: number; maxY: number } {
  const hw = width / 2;
  const hh = height / 2;
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  const ex = hw * cos + hh * sin;
  const ey = hw * sin + hh * cos;
  return {
    minX: cx - ex,
    maxX: cx + ex,
    minY: cy - ey,
    maxY: cy + ey,
  };
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function pointOnSegmentInBandY(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  bandMinX: number,
  bandMaxX: number
): number[] {
  // Sample points + segment intersections against X bounds to get conservative Y bounds inside vertical sweep lane
  const ys: number[] = [];
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    if (px >= bandMinX && px <= bandMaxX) {
      ys.push(py);
    }
  }
  return ys;
}

function pointOnSegmentInBandX(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  bandMinY: number,
  bandMaxY: number
): number[] {
  const xs: number[] = [];
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    if (py >= bandMinY && py <= bandMaxY) {
      xs.push(px);
    }
  }
  return xs;
}

/**
 * Computes conservative swept 3D footprint and selects the safest hinge mode (`top`, `left`, `compact`, or `none`)
 * so the turning page never clips the board, frame, nearby items (notes/photos/docs), or ropes.
 */
export function computePageTurnClearance(params: {
  stackId: string;
  x: number;
  y: number;
  stackZ: number;
  width: number;
  height: number;
  rotation: number;
  bounds: BoardBounds;
  obstacles?: ReadonlyArray<TurnObstacleBox>;
  ropes?: ReadonlyArray<TurnRopeSegment>;
}): PageTurnClearanceResult {
  const { stackId, x, y, stackZ, width, height, rotation, bounds } = params;
  const obstacles = params.obstacles ?? [];
  const ropes = params.ropes ?? [];

  const stackBox = getRotatedRectWorldBox(x, y, width, height, rotation);
  const safeBoardLeft = bounds.left + TURN_BOARD_FRAME_SAFE_MARGIN;
  const safeBoardRight = bounds.right - TURN_BOARD_FRAME_SAFE_MARGIN;
  const safeBoardTop = bounds.top - TURN_BOARD_FRAME_SAFE_MARGIN;
  const safeBoardBottom = bounds.bottom + TURN_BOARD_FRAME_SAFE_MARGIN;

  // Verify the stack footprint itself fits inside frame-safe bounds; otherwise disable turn safely
  const stackInsideBoard =
    stackBox.minX >= bounds.left + 0.05 &&
    stackBox.maxX <= bounds.right - 0.05 &&
    stackBox.minY >= bounds.bottom + 0.05 &&
    stackBox.maxY <= bounds.top - 0.05;

  let freeTop = Math.max(0, safeBoardTop - stackBox.maxY - TURN_SAFETY_MARGIN);
  let freeLeft = Math.max(0, stackBox.minX - safeBoardLeft - TURN_SAFETY_MARGIN);

  // Trim exterior top headroom by overlapping items or external ropes above stack
  const topLaneMinX = stackBox.minX - TURN_SAFETY_MARGIN;
  const topLaneMaxX = stackBox.maxX + TURN_SAFETY_MARGIN;
  for (const obs of obstacles) {
    if (obs.id === stackId) continue;
    if (obs.maxX >= topLaneMinX && obs.minX <= topLaneMaxX && obs.maxY > stackBox.maxY) {
      const gap = Math.max(0, obs.minY - stackBox.maxY - TURN_SAFETY_MARGIN - SHEET_PHYSICAL_THICKNESS);
      freeTop = Math.min(freeTop, gap);
    }
  }
  for (const seg of ropes) {
    if (seg.fromId === stackId || seg.toId === stackId) continue;
    const ys = pointOnSegmentInBandY(seg.ax, seg.ay, seg.bx, seg.by, topLaneMinX, topLaneMaxX);
    for (const ry of ys) {
      if (ry > stackBox.maxY) {
        const gap = Math.max(0, ry - stackBox.maxY - TURN_SAFETY_MARGIN - SHEET_PHYSICAL_THICKNESS);
        freeTop = Math.min(freeTop, gap);
      }
    }
  }

  // Trim exterior left headroom by overlapping items or external ropes left of stack
  const leftLaneMinY = stackBox.minY - TURN_SAFETY_MARGIN;
  const leftLaneMaxY = stackBox.maxY + TURN_SAFETY_MARGIN;
  for (const obs of obstacles) {
    if (obs.id === stackId) continue;
    if (obs.maxY >= leftLaneMinY && obs.minY <= leftLaneMaxY && obs.minX < stackBox.minX) {
      const gap = Math.max(0, stackBox.minX - obs.maxX - TURN_SAFETY_MARGIN - SHEET_PHYSICAL_THICKNESS);
      freeLeft = Math.min(freeLeft, gap);
    }
  }
  for (const seg of ropes) {
    if (seg.fromId === stackId || seg.toId === stackId) continue;
    const xs = pointOnSegmentInBandX(seg.ax, seg.ay, seg.bx, seg.by, leftLaneMinY, leftLaneMaxY);
    for (const rx of xs) {
      if (rx < stackBox.minX) {
        const gap = Math.max(0, stackBox.minX - rx - TURN_SAFETY_MARGIN - SHEET_PHYSICAL_THICKNESS);
        freeLeft = Math.min(freeLeft, gap);
      }
    }
  }

  const desiredTopSwing = Math.min(height * 0.24, 0.95);
  const desiredLeftSwing = Math.min(width * 0.24, 0.88);
  const minTopThreshold = Math.min(0.36, height * 0.1);
  const minLeftThreshold = Math.min(0.36, width * 0.1);

  let mode: PageTurnHingeMode = 'compact';
  let shaderHingeMode: 0 | 1 = 0;
  let maxSwingOut = 0;
  let radius = 0.16;
  let hingeInset = 0;

  if (!stackInsideBoard) {
    mode = 'none';
    radius = 0;
  } else if (freeTop >= minTopThreshold) {
    mode = 'top';
    shaderHingeMode = 0;
    maxSwingOut = Math.min(desiredTopSwing, freeTop);
    radius = clampVal(maxSwingOut * 0.68, 0.12, Math.min(0.42, height * 0.14));
    hingeInset = Math.max(0, radius - maxSwingOut);
  } else if (freeLeft >= minLeftThreshold && freeLeft > freeTop) {
    mode = 'left';
    shaderHingeMode = 1;
    maxSwingOut = Math.min(desiredLeftSwing, freeLeft);
    radius = clampVal(maxSwingOut * 0.68, 0.12, Math.min(0.38, width * 0.14));
    hingeInset = Math.max(0, radius - maxSwingOut);
  } else {
    // Tight corner / crowded stack: compact roll stays strictly inside stack XY bounds
    mode = 'compact';
    shaderHingeMode = 0;
    maxSwingOut = 0;
    radius = clampVal(Math.min(height, width) * 0.1, 0.09, 0.24);
    hingeInset = radius;
  }

  // Compute complete swept 3D bounding box including sheet thickness & curl radius
  const localMinX = mode === 'left' ? -width / 2 - maxSwingOut : -width / 2;
  const localMaxX = width / 2;
  const localMinY = -height / 2;
  const localMaxY = mode === 'top' ? height / 2 + maxSwingOut : height / 2;

  const sweptW = localMaxX - localMinX;
  const sweptH = localMaxY - localMinY;
  const localCx = (localMinX + localMaxX) / 2;
  const localCy = (localMinY + localMaxY) / 2;
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  const worldCx = x + localCx * cosR - localCy * sinR;
  const worldCy = y + localCx * sinR + localCy * cosR;

  const sweptXY = getRotatedRectWorldBox(worldCx, worldCy, sweptW, sweptH, rotation);
  // Clamp safe board interior checks
  const minZ = stackZ + TURN_BASE_Z_LIFT;
  const maxZ = minZ + 2 * radius + SHEET_PHYSICAL_THICKNESS;

  // Final safety check against frame limits (zero silent clipping)
  if (
    mode !== 'none' &&
    (sweptXY.minX < bounds.left + 0.05 ||
      sweptXY.maxX > bounds.right - 0.05 ||
      sweptXY.minY < bounds.bottom + 0.05 ||
      sweptXY.maxY > bounds.top - 0.05 ||
      safeBoardRight <= safeBoardLeft ||
      safeBoardTop <= safeBoardBottom)
  ) {
    mode = 'none';
    maxSwingOut = 0;
    radius = 0;
  }

  return {
    mode,
    shaderHingeMode,
    radius,
    maxSwingOut,
    hingeInset,
    freeTop,
    freeLeft,
    sweptWorldBox: {
      minX: sweptXY.minX,
      maxX: sweptXY.maxX,
      minY: sweptXY.minY,
      maxY: sweptXY.maxY,
      minZ,
      maxZ,
    },
  };
}

export type TurnPhase = 'idle' | 'waiting' | 'turning' | 'done';

export interface PureTurnControllerState {
  phase: TurnPhase;
  direction: 'next' | 'prev';
  waitStartMs: number;
  turnStartMs: number;
  durationMs: number;
  waitTimeoutMs: number;
  progress: number;
}

export function createPureTurnControllerState(
  direction: 'next' | 'prev' = 'next',
  durationMs: number = PAGE_TURN_DURATION_MS,
  waitTimeoutMs: number = PAGE_TURN_WAIT_TIMEOUT_MS
): PureTurnControllerState {
  return {
    phase: 'idle',
    direction,
    waitStartMs: 0,
    turnStartMs: 0,
    durationMs,
    waitTimeoutMs,
    progress: direction === 'prev' ? 1 : 0,
  };
}

export function beginPureTurn(
  state: PureTurnControllerState,
  direction: 'next' | 'prev',
  nowMs: number,
  texturesReady: boolean,
  reducedMotion: boolean
): PureTurnControllerState {
  if (state.phase === 'waiting' || state.phase === 'turning') {
    return state;
  }
  if (reducedMotion) {
    return {
      ...state,
      phase: 'done',
      direction,
      progress: direction === 'prev' ? 0 : 1,
    };
  }
  if (texturesReady) {
    return {
      ...state,
      phase: 'turning',
      direction,
      waitStartMs: nowMs,
      turnStartMs: nowMs,
      progress: direction === 'prev' ? 1 : 0,
    };
  }
  return {
    ...state,
    phase: 'waiting',
    direction,
    waitStartMs: nowMs,
    turnStartMs: 0,
    progress: direction === 'prev' ? 1 : 0,
  };
}

export function stepPureTurn(
  state: PureTurnControllerState,
  nowMs: number,
  texturesReady: boolean
): PureTurnControllerState {
  if (state.phase === 'waiting') {
    const waited = nowMs - state.waitStartMs;
    if (texturesReady || waited >= state.waitTimeoutMs) {
      return {
        ...state,
        phase: 'turning',
        turnStartMs: nowMs,
        progress: state.direction === 'prev' ? 1 : 0,
      };
    }
    return state;
  }

  if (state.phase !== 'turning') {
    return state;
  }

  const rawT = Math.min(1, Math.max(0, (nowMs - state.turnStartMs) / Math.max(1, state.durationMs)));
  const progress = computeTurnCurlProgress(rawT, state.direction);
  if (rawT >= 1) {
    return {
      ...state,
      phase: 'done',
      progress,
    };
  }
  return {
    ...state,
    progress,
  };
}

export function cancelPureTurn(state: PureTurnControllerState): PureTurnControllerState {
  return {
    ...state,
    phase: 'idle',
    progress: state.direction === 'prev' ? 1 : 0,
  };
}
