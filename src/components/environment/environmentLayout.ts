import {
  BOARD_DEPTH,
  type BoardBounds,
  FRAME_OVERLAP,
  FRAME_WIDTH,
  WALL_GAP,
  getBoardDimensions,
} from '../../types/board';

export interface BoxRect {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
}

export interface RoomBounds {
  left: number;
  right: number;
  floorY: number;
  ceilingY: number;
  wallZ: number;
  backWallZ: number;
  width: number;
  height: number;
  depth: number;
  centerX: number;
  centerY: number;
  centerZ: number;
}

export interface EnvironmentLayout {
  readonly room: RoomBounds;
  readonly scale: number;
  readonly wainscotTopY: number;
  readonly wallZ: number;
  readonly frameOuterBounds: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
  readonly ledge: BoxRect;
  readonly rug: { x: number; y: number; z: number; w: number; d: number };
  readonly ceilingBeamsZ: readonly [number, number];
  readonly cabinets: readonly BoxRect[];
  readonly bookshelf: BoxRect;
  readonly desk: {
    x: number;
    z: number;
    w: number;
    d: number;
    topY: number;
    topThickness: number;
    chairX: number;
    chairZ: number;
    chairRotY: number;
  };
  readonly window: {
    z: number;
    y: number;
    w: number;
    h: number;
    stripesX: number;
    stripesZ: number;
    stripesW: number;
    stripesD: number;
  };
  readonly rightWallBoard: {
    z: number;
    y: number;
    w: number;
    h: number;
  };
  readonly evidenceBoxes: readonly {
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    d: number;
    rotY: number;
  }[];
  readonly coatStand: {
    x: number;
    z: number;
    height: number;
  };
  readonly clock: {
    x: number;
    y: number;
    z: number;
    radius: number;
  };
  readonly pendant: {
    x: number;
    shadeY: number;
    z: number;
    cordTopY: number;
    shadeRadius: number;
    shadeHeight: number;
  };
  readonly backDoor: {
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Pure room layout solver deriving the entire enclosed Detective Case Room
 * directly from live board bounds (`8x5` to `60x40`, including asymmetric resizes).
 *
 * Guarantees:
 * - Enclosed 4 walls + floor + ceiling with roomWidth ~= 2.5x board width & roomHeight ~= 2.0x board height.
 * - Main wall sits strictly behind board core slab & mounting cleats (`z = -BOARD_DEPTH - WALL_GAP`).
 * - Every piece of furniture rests solidly on `floorY` (zero floating geometry).
 * - Only a thin ledge sits below the board; ALL furniture stays outside `[frameLeft, frameRight]`.
 * - Nothing intersects the board frame or obscures the board from reachable camera angles.
 */
export function computeRoomLayout(bounds: BoardBounds): EnvironmentLayout {
  const { width, height, centerX, centerY } = getBoardDimensions(bounds);
  const frameOuter = FRAME_WIDTH - FRAME_OVERLAP; // 0.31u

  const frameLeft = bounds.left - frameOuter;
  const frameRight = bounds.right + frameOuter;
  const frameTop = bounds.top + frameOuter;
  const frameBottom = bounds.bottom - frameOuter;
  const frameWidth = frameRight - frameLeft;
  const frameHeight = frameTop - frameBottom;

  // Room dimensions (~2.5x board width, ~2.0x board height, generous depth for portrait/FIT/zoom-out)
  const roomWidth = Math.max(30, width * 2.5);
  const roomHeight = Math.max(15.5, height * 2.0);
  const roomDepth = Math.max(40, roomWidth * 1.15, roomHeight * 2.15);

  // Subtle furniture scale proportional to board height (1.0 at standard 16x9 board)
  const s = clamp(height / 9, 0.78, 2.4);

  const wallZ = -BOARD_DEPTH - WALL_GAP; // -0.42
  const backWallZ = wallZ + roomDepth;
  const left = centerX - roomWidth / 2;
  const right = centerX + roomWidth / 2;

  // Distribute remaining vertical space naturally: ~60% below frame (standing height), ~40% above (pendant)
  const vertSlack = Math.max(4.6, roomHeight - frameHeight);
  const floorClearance = Math.min(vertSlack * 0.6, Math.max(3.6, vertSlack - 2.6 * s));
  const floorY = frameBottom - floorClearance;
  const ceilingY = floorY + roomHeight;

  const wainscotHeight = clamp(roomHeight * 0.28, 3.6, floorClearance + 0.15);
  const wainscotTopY = floorY + wainscotHeight;

  // Thin wooden ledge directly below the board frame (never covers the writing surface or tray)
  const ledgeH = 0.24 * clamp(s, 0.85, 1.35);
  const ledgeD = 0.56 * clamp(s, 0.85, 1.4);
  const ledge: BoxRect = {
    x: centerX,
    y: frameBottom - 0.58 * clamp(s, 0.85, 1.35),
    z: wallZ + ledgeD / 2,
    w: Math.min(roomWidth - 4, frameWidth + 1.4 * s),
    h: ledgeH,
    d: ledgeD,
  };

  // Muted area rug sitting flush on floorY in front of the main wall
  const rug: EnvironmentLayout['rug'] = {
    x: centerX,
    y: floorY + 0.015,
    z: wallZ + roomDepth * 0.34,
    w: Math.min(roomWidth * 0.62, width * 1.45),
    d: Math.min(roomDepth * 0.44, Math.max(8, height * 1.35)),
  };

  // Two structural ceiling beams running left-to-right
  const ceilingBeamsZ: readonly [number, number] = [
    wallZ + roomDepth * 0.28,
    wallZ + roomDepth * 0.7,
  ];

  // Available wall bands strictly outside the board frame
  const leftBandStart = left + 0.75 * s;
  const leftBandEnd = frameLeft - 1.2 * s;
  const leftBandW = Math.max(5.5, leftBandEnd - leftBandStart);

  const rightBandStart = frameRight + 1.2 * s;
  const rightBandEnd = right - 0.75 * s;
  const rightBandW = Math.max(5.5, rightBandEnd - rightBandStart);

  // 3 dark steel filing cabinets along left of main wall, resting strictly on floorY
  const cabCount = 3;
  const cabGap = 0.14 * s;
  const cabW = Math.min(2.45 * s, (leftBandW - cabGap * (cabCount - 1) - 0.4 * s) / cabCount);
  const cabH = Math.min(roomHeight * 0.41, 6.9 * s);
  const cabD = 2.15 * s;
  const cabGroupW = cabCount * cabW + (cabCount - 1) * cabGap;
  const cabStartX = leftBandEnd - cabGroupW - 0.25 * s;
  const cabinets: BoxRect[] = Array.from({ length: cabCount }, (_, i) => ({
    x: cabStartX + cabW / 2 + i * (cabW + cabGap),
    y: floorY + cabH / 2,
    z: wallZ + cabD / 2 + 0.12,
    w: cabW,
    h: cabH,
    d: cabD,
  }));

  // Tall wooden bookshelf along right of main wall, resting strictly on floorY
  const shelfW = Math.min(7.2 * s, rightBandW - 0.45 * s);
  const shelfH = Math.min(roomHeight * 0.62, 10.6 * s);
  const shelfD = 1.65 * s;
  const bookshelf: BoxRect = {
    x: rightBandStart + shelfW / 2 + 0.2 * s,
    y: floorY + shelfH / 2,
    z: wallZ + shelfD / 2 + 0.08,
    w: shelfW,
    h: shelfH,
    d: shelfD,
  };

  // Detective desk standing solidly on floorY near left wall (never crossing frameLeft)
  const deskW = clamp(4.2 * s, 3.2, Math.max(3.6, Math.min(6.4 * s, leftBandW * 0.56)));
  const deskD = clamp(7.2 * s, 5.2, Math.min(roomDepth * 0.34, 9.6 * s));
  const deskTopY = floorY + clamp(4.15 * s, 3.4, Math.max(3.8, floorClearance * 0.88));
  const deskTopThickness = 0.28 * clamp(s, 0.85, 1.35);
  const deskX = left + deskW / 2 + 0.85 * s;
  const deskZ = wallZ + cabD + deskD * 0.5 + 1.5 * s;

  // Wooden swivel chair pulled slightly aside toward camera/center
  const chairX = deskX + deskW / 2 + 1.25 * s;
  const chairZ = deskZ + 0.85 * s;

  // Recessed window with venetian blinds on the LEFT wall (aligned cleanly behind/above desk)
  const winW = Math.min(roomDepth * 0.3, 9.0 * s);
  const winH = Math.min(roomHeight * 0.44, 7.2 * s);
  const winZ = deskZ - 0.3 * s;
  const winY = Math.min(ceilingY - winH / 2 - 1.3 * s, wainscotTopY + winH / 2 + 0.55 * s);

  // Framed city map + abstract cards + red string on RIGHT wall (smaller & visibly separate)
  const mapW = Math.min(roomDepth * 0.24, 6.2 * s);
  const mapH = Math.min(roomHeight * 0.32, 4.4 * s);
  const mapZ = wallZ + shelfD + mapW * 0.5 + 1.8 * s;
  const mapY = Math.min(ceilingY - mapH / 2 - 1.6 * s, centerY + 0.45 * s);

  // Stacked evidence boxes resting on floorY along the right wall
  const bx1 = right - 1.55 * s;
  const bz1 = mapZ + 1.6 * s;
  const b1H = 1.45 * s;
  const b2H = 1.32 * s;
  const b3H = 1.18 * s;
  const evidenceBoxes = [
    { x: bx1, y: floorY + b1H / 2, z: bz1, w: 2.0 * s, h: b1H, d: 1.5 * s, rotY: 0.08 },
    { x: bx1 - 0.12 * s, y: floorY + b1H + b2H / 2, z: bz1 - 0.05 * s, w: 1.85 * s, h: b2H, d: 1.38 * s, rotY: -0.14 },
    { x: bx1 - 0.05 * s, y: floorY + b3H / 2, z: bz1 - 1.95 * s, w: 1.9 * s, h: b3H, d: 1.45 * s, rotY: -0.04 },
  ];

  // Coat stand with hat & coat resting solidly on floorY in right-front zone
  const coatStand = {
    x: right - 2.1 * s,
    z: wallZ + Math.min(roomDepth - 4.0 * s, Math.max(bz1 + 4.0 * s, roomDepth * 0.56)),
    height: Math.min(roomHeight * 0.62, 10.6 * s),
  };

  // Static round wall clock mounted above the cabinets (never touches board frame)
  const clockRadius = clamp(1.02 * s, 0.78, 2.0);
  const clockX = cabStartX + cabGroupW * 0.5;
  const clockMaxY = ceilingY - clockRadius - 0.9 * s;
  const clockMinY = floorY + cabH + clockRadius + 1.35 * s;
  const clockY = clamp(centerY + frameHeight * 0.28, clockMinY, Math.max(clockMinY, clockMaxY));

  // Overhead pendant lamp centered strictly above the board frame
  const pendantShadeY = Math.min(ceilingY - 0.85 * s, frameTop + Math.max(1.55 * s, (ceilingY - frameTop) * 0.46));
  const pendant = {
    x: centerX,
    shadeY: pendantShadeY,
    z: wallZ + 2.0 * clamp(s, 0.85, 1.8),
    cordTopY: ceilingY,
    shadeRadius: 1.28 * clamp(s, 0.85, 1.8),
    shadeHeight: 0.68 * clamp(s, 0.85, 1.6),
  };

  // Paneled office door on the back (camera-side) wall
  const doorH = Math.min(roomHeight * 0.76, 12.6 * s);
  const doorW = Math.min(roomWidth * 0.16, 5.4 * s);
  const backDoor = {
    x: centerX + roomWidth * 0.16,
    y: floorY + doorH / 2,
    z: backWallZ - 0.08,
    w: doorW,
    h: doorH,
  };

  return {
    room: {
      left,
      right,
      floorY,
      ceilingY,
      wallZ,
      backWallZ,
      width: roomWidth,
      height: roomHeight,
      depth: roomDepth,
      centerX,
      centerY: (floorY + ceilingY) / 2,
      centerZ: (wallZ + backWallZ) / 2,
    },
    scale: s,
    wainscotTopY,
    wallZ,
    frameOuterBounds: {
      left: frameLeft,
      right: frameRight,
      top: frameTop,
      bottom: frameBottom,
      width: frameWidth,
      height: frameHeight,
    },
    ledge,
    rug,
    ceilingBeamsZ,
    cabinets,
    bookshelf,
    desk: {
      x: deskX,
      z: deskZ,
      w: deskW,
      d: deskD,
      topY: deskTopY,
      topThickness: deskTopThickness,
      chairX,
      chairZ,
      chairRotY: -0.58,
    },
    window: {
      z: winZ,
      y: winY,
      w: winW,
      h: winH,
      stripesX: left + Math.min(roomWidth * 0.25, 7.2 * s),
      stripesZ: winZ,
      stripesW: Math.min(roomWidth * 0.36, 11.5 * s),
      stripesD: winW * 1.15,
    },
    rightWallBoard: {
      z: mapZ,
      y: mapY,
      w: mapW,
      h: mapH,
    },
    evidenceBoxes,
    coatStand,
    clock: {
      x: clockX,
      y: clockY,
      z: wallZ + 0.09,
      radius: clockRadius,
    },
    pendant,
    backDoor,
  };
}
