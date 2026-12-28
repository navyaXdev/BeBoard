import * as THREE from 'three';
import type { EnvironmentLayout } from './environmentLayout';
import type { EnvironmentPalette } from './environmentTheme';
import {
  type ColoredGeometryPart,
  addBevelBox,
  addBox,
  addCylinder,
  addSphere,
  addTorus,
  mergeColoredParts,
} from './meshBuilder';

export interface InstancedBoxTransform {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  color: string;
}

export interface DecalTransform {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  color: string;
}

export interface BuiltRoomGeometry {
  readonly woodGeo: THREE.BufferGeometry;
  readonly propsGeo: THREE.BufferGeometry;
  readonly brassGeo: THREE.BufferGeometry;
  readonly books: readonly InstancedBoxTransform[];
  readonly shadows: readonly DecalTransform[];
  readonly glows: readonly DecalTransform[];
  readonly pendantBulbPos: [number, number, number];
  readonly pendantConePos: [number, number, number];
  readonly pendantConeSize: { rt: number; rb: number; h: number };
  readonly dispose: () => void;
}

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addWainscotPanelWall(
  woodParts: ColoredGeometryPart[],
  length: number,
  floorY: number,
  wainscotTopY: number,
  axis: 'z-front' | 'z-back' | 'x-left' | 'x-right',
  coord: number,
  spanStart: number,
  palette: EnvironmentPalette,
  s: number
): void {
  const wh = wainscotTopY - floorY;
  const thick = 0.08;
  const panelCount = Math.max(4, Math.min(18, Math.round(length / (2.9 * s))));
  const step = length / panelCount;
  const railH = 0.22 * Math.min(1.4, s);
  const baseH = 0.42 * Math.min(1.4, s);

  const place = (
    along: number,
    y: number,
    out: number,
    wAlong: number,
    h: number,
    dOut: number,
    col: string
  ) => {
    if (axis === 'z-front') {
      addBox(woodParts, wAlong, h, dOut, spanStart + along, y, coord + out, col, {
        bottomAo: 0.72,
        ambient: 0.58,
      });
    } else if (axis === 'z-back') {
      addBox(woodParts, wAlong, h, dOut, spanStart + along, y, coord - out, col, {
        bottomAo: 0.72,
        ambient: 0.55,
      });
    } else if (axis === 'x-left') {
      addBox(woodParts, dOut, h, wAlong, coord + out, y, spanStart + along, col, {
        bottomAo: 0.72,
        ambient: 0.58,
      });
    } else {
      addBox(woodParts, dOut, h, wAlong, coord - out, y, spanStart + along, col, {
        bottomAo: 0.72,
        ambient: 0.58,
      });
    }
  };

  // Base wainscoting backing band
  place(length / 2, floorY + wh / 2, thick / 2, length, wh, thick, palette.woodDarkHex);
  // Crisp baseboard skirting
  place(length / 2, floorY + baseH / 2, thick + 0.04, length, baseH, 0.1, palette.woodBaseHex);
  // Chair rail molding cap along top of wainscoting
  place(length / 2, wainscotTopY + railH / 2, thick + 0.06, length, railH, 0.14, palette.woodBaseHex);

  // Raised recessed panel stiles between wainscot bays
  for (let i = 0; i <= panelCount; i++) {
    const along = i * step;
    place(
      along,
      floorY + baseH + (wh - baseH) / 2,
      thick + 0.025,
      0.16 * Math.min(1.3, s),
      Math.max(0.4, wh - baseH),
      0.06,
      palette.woodBaseHex
    );
  }
}

export function buildRoomGeometry(
  layout: EnvironmentLayout,
  palette: EnvironmentPalette
): BuiltRoomGeometry {
  const { room, scale: s, wainscotTopY, wallZ } = layout;
  const woodParts: ColoredGeometryPart[] = [];
  const propsParts: ColoredGeometryPart[] = [];
  const brassParts: ColoredGeometryPart[] = [];
  const books: InstancedBoxTransform[] = [];
  const shadows: DecalTransform[] = [];
  const glows: DecalTransform[] = [];

  // ---------------------------------------------------------------------------
  // 1. ARCHITECTURAL WOOD TRIM: wainscoting (all 4 walls), ceiling beams, ledge
  // ---------------------------------------------------------------------------
  addWainscotPanelWall(woodParts, room.width, room.floorY, wainscotTopY, 'z-front', wallZ, room.left, palette, s);
  addWainscotPanelWall(woodParts, room.width, room.floorY, wainscotTopY, 'z-back', room.backWallZ, room.left, palette, s);
  addWainscotPanelWall(woodParts, room.depth, room.floorY, wainscotTopY, 'x-left', room.left, wallZ, palette, s);
  addWainscotPanelWall(woodParts, room.depth, room.floorY, wainscotTopY, 'x-right', room.right, wallZ, palette, s);

  // Two structural timber ceiling beams spanning width
  const beamH = 0.62 * Math.min(1.5, s);
  const beamD = 0.72 * Math.min(1.5, s);
  for (const bz of layout.ceilingBeamsZ) {
    addBox(woodParts, room.width, beamH, beamD, room.centerX, room.ceilingY - beamH / 2, bz, palette.beamHex, {
      ambient: 0.48,
      keyWeight: 0.25,
      bottomAo: 0.7,
    });
  }

  // Thin bevelled wood ledge directly under the board frame (never covers writing surface)
  addBevelBox(
    woodParts,
    layout.ledge.w,
    layout.ledge.h,
    layout.ledge.d,
    0.04,
    layout.ledge.x,
    layout.ledge.y,
    layout.ledge.z,
    palette.woodBaseHex,
    { ambient: 0.66, keyWeight: 0.36 }
  );

  // ---------------------------------------------------------------------------
  // 2. FILING CABINETS (3 dark steel units left of board, flush on floorY)
  // ---------------------------------------------------------------------------
  for (let ci = 0; ci < layout.cabinets.length; ci++) {
    const cab = layout.cabinets[ci];
    addBevelBox(
      propsParts,
      cab.w,
      cab.h,
      cab.d,
      0.045 * s,
      cab.x,
      cab.y,
      cab.z,
      palette.cabinetSteelHex,
      { bottomAo: 0.68, ambient: 0.64, coolLeftTint: palette.theme === 'dark' ? 0.14 : 0 }
    );
    // Subtle dark steel plinth
    addBox(
      propsParts,
      cab.w * 0.96,
      0.16 * s,
      cab.d * 0.94,
      cab.x,
      room.floorY + 0.08 * s,
      cab.z,
      palette.cabinetDarkHex
    );

    // 4 drawer fronts + recessed seams + brass label holders & pulls
    const drawers = 4;
    const usableH = cab.h - 0.38 * s;
    const dh = usableH / drawers;
    const frontZ = cab.z + cab.d / 2;
    for (let d = 0; d < drawers; d++) {
      const dy = room.floorY + 0.24 * s + dh * d + dh / 2;
      addBevelBox(
        propsParts,
        cab.w - 0.18 * s,
        dh - 0.1 * s,
        0.06 * s,
        0.018 * s,
        cab.x,
        dy,
        frontZ + 0.02 * s,
        d % 2 === 0 ? palette.cabinetSteelHex : palette.cabinetDarkHex,
        { ambient: 0.7 }
      );
      // Label frame
      addBox(
        brassParts,
        cab.w * 0.28,
        dh * 0.18,
        0.03 * s,
        cab.x,
        dy + dh * 0.16,
        frontZ + 0.06 * s,
        palette.brassHex
      );
      // Drawer pull bar
      addBox(
        brassParts,
        cab.w * 0.24,
        0.065 * s,
        0.085 * s,
        cab.x,
        dy - dh * 0.08,
        frontZ + 0.085 * s,
        palette.chromeHex
      );
    }

    // Contact shadow under each cabinet
    shadows.push({
      x: cab.x,
      y: room.floorY + 0.02,
      z: cab.z + 0.25 * s,
      w: cab.w + 1.0 * s,
      h: cab.d + 1.0 * s,
      rotX: -Math.PI / 2,
      rotY: 0,
      rotZ: 0,
      color: '#000000',
    });
  }

  // Case folder resting neatly on top of the middle filing cabinet
  const midCab = layout.cabinets[1] ?? layout.cabinets[0];
  if (midCab) {
    const cabTopY = room.floorY + midCab.h;
    addBox(
      propsParts,
      midCab.w * 0.62,
      0.06 * s,
      midCab.d * 0.56,
      midCab.x - 0.1 * s,
      cabTopY + 0.03 * s,
      midCab.z + 0.06 * s,
      palette.folderColors[0],
      { rotY: 0.22 }
    );
    addBox(
      propsParts,
      midCab.w * 0.58,
      0.055 * s,
      midCab.d * 0.52,
      midCab.x + 0.06 * s,
      cabTopY + 0.085 * s,
      midCab.z - 0.04 * s,
      palette.folderColors[1],
      { rotY: -0.14 }
    );
  }

  // ---------------------------------------------------------------------------
  // 3. TALL BOOKSHELF (right of board, instanced books & archive boxes)
  // ---------------------------------------------------------------------------
  const bs = layout.bookshelf;
  const bsBottomY = room.floorY;
  const bsTopY = bsBottomY + bs.h;
  const bsSideT = 0.2 * s;
  // Back panel
  addBox(woodParts, bs.w, bs.h, 0.1 * s, bs.x, bs.y, bs.z - bs.d / 2 + 0.05 * s, palette.woodDarkHex, {
    bottomAo: 0.66,
    ambient: 0.5,
  });
  // Left & right side walls
  addBox(woodParts, bsSideT, bs.h, bs.d, bs.x - bs.w / 2 + bsSideT / 2, bs.y, bs.z, palette.woodBaseHex, { bottomAo: 0.68 });
  addBox(woodParts, bsSideT, bs.h, bs.d, bs.x + bs.w / 2 - bsSideT / 2, bs.y, bs.z, palette.woodBaseHex, { bottomAo: 0.68 });
  // Crown molding top & plinth base
  addBevelBox(woodParts, bs.w + 0.28 * s, 0.3 * s, bs.d + 0.24 * s, 0.04, bs.x, bsTopY - 0.12 * s, bs.z + 0.05 * s, palette.woodBaseHex);
  addBox(woodParts, bs.w, 0.32 * s, bs.d, bs.x, bsBottomY + 0.16 * s, bs.z, palette.woodDarkHex);

  const shelfLevels = 5;
  const innerBottom = bsBottomY + 0.32 * s;
  const innerTop = bsTopY - 0.28 * s;
  const innerH = innerTop - innerBottom;
  const innerW = bs.w - bsSideT * 2;
  const shelfGap = innerH / shelfLevels;
  const rngBooks = createSeededRng(4109);

  for (let lv = 0; lv < shelfLevels; lv++) {
    const sy = innerBottom + lv * shelfGap;
    if (lv > 0) {
      addBox(woodParts, innerW, 0.14 * s, bs.d - 0.12 * s, bs.x, sy, bs.z + 0.02 * s, palette.woodBaseHex, {
        ambient: 0.6,
      });
    }
    const rowBaseY = sy + (lv > 0 ? 0.07 * s : 0);
    const maxBookH = shelfGap - 0.24 * s;
    let cursorX = bs.x - innerW / 2 + 0.14 * s;
    const endX = bs.x + innerW / 2 - 0.14 * s;

    // Place a couple of labelled archive boxes on lower shelves
    if (lv === 0 || lv === 2) {
      const boxCount = lv === 0 ? 2 : 1;
      for (let bi = 0; bi < boxCount && cursorX + 1.45 * s < endX; bi++) {
        const bw = (1.18 + rngBooks() * 0.25) * s;
        const bh = Math.min(maxBookH * 0.82, (0.95 + rngBooks() * 0.15) * s);
        const bd = bs.d * 0.72;
        books.push({
          x: cursorX + bw / 2,
          y: rowBaseY + bh / 2,
          z: bs.z + 0.06 * s,
          w: bw,
          h: bh,
          d: bd,
          rotY: (rngBooks() - 0.5) * 0.06,
          color: palette.archiveBoxPalette[(lv + bi) % palette.archiveBoxPalette.length],
        });
        cursorX += bw + 0.2 * s;
      }
    }

    // Fill remainder of shelf with varied hardcover books
    while (cursorX + 0.22 * s < endX) {
      if (rngBooks() > 0.9) {
        cursorX += (0.28 + rngBooks() * 0.3) * s;
        continue;
      }
      const bw = (0.16 + rngBooks() * 0.18) * s;
      if (cursorX + bw > endX) break;
      const bh = maxBookH * (0.62 + rngBooks() * 0.36);
      const bd = bs.d * (0.58 + rngBooks() * 0.22);
      const tilt = rngBooks() > 0.92 ? (rngBooks() - 0.5) * 0.18 : 0;
      books.push({
        x: cursorX + bw / 2,
        y: rowBaseY + bh / 2,
        z: bs.z + 0.05 * s + (rngBooks() - 0.5) * 0.1 * s,
        w: bw,
        h: bh,
        d: bd,
        rotY: tilt,
        color: palette.bookPalette[Math.floor(rngBooks() * palette.bookPalette.length)],
      });
      cursorX += bw + 0.03 * s;
    }
  }

  shadows.push({
    x: bs.x,
    y: room.floorY + 0.02,
    z: bs.z + 0.3 * s,
    w: bs.w + 1.2 * s,
    h: bs.d + 1.2 * s,
    rotX: -Math.PI / 2,
    rotY: 0,
    rotZ: 0,
    color: '#000000',
  });

  // ---------------------------------------------------------------------------
  // 4. DETECTIVE DESK (left side, solidly grounded on floorY) + props
  // ---------------------------------------------------------------------------
  const dk = layout.desk;
  const dkH = dk.topY - room.floorY;
  const bodyH = dkH - dk.topThickness;

  // Thick bevelled wooden desktop
  addBevelBox(
    woodParts,
    dk.w + 0.34 * s,
    dk.topThickness,
    dk.d + 0.34 * s,
    0.05 * s,
    dk.x,
    dk.topY - dk.topThickness / 2,
    dk.z,
    palette.woodBaseHex,
    { ambient: 0.72, keyWeight: 0.38 }
  );

  // Two solid drawer pedestals reaching flush down to room.floorY (never floating!)
  const pedW = dk.w * 0.88;
  const pedD = dk.d * 0.27;
  const frontPedZ = dk.z + dk.d * 0.34;
  const backPedZ = dk.z - dk.d * 0.34;
  for (const pz of [frontPedZ, backPedZ]) {
    addBox(woodParts, pedW, bodyH, pedD, dk.x, room.floorY + bodyH / 2, pz, palette.woodDarkHex, {
      bottomAo: 0.65,
      ambient: 0.62,
    });
    // 3 drawer fronts facing toward center of room (+X)
    for (let di = 0; di < 3; di++) {
      const dh = (bodyH - 0.32 * s) / 3;
      const dy = room.floorY + 0.22 * s + di * dh + dh / 2;
      addBevelBox(
        woodParts,
        0.08 * s,
        dh - 0.1 * s,
        pedD - 0.16 * s,
        0.02 * s,
        dk.x + pedW / 2 + 0.02 * s,
        dy,
        pz,
        palette.woodBaseHex
      );
      addBox(
        brassParts,
        0.07 * s,
        0.07 * s,
        pedD * 0.28,
        dk.x + pedW / 2 + 0.09 * s,
        dy,
        pz,
        palette.brassHex
      );
    }
  }
  // Modesty panel connecting pedestals facing left wall side
  addBox(woodParts, 0.14 * s, bodyH * 0.86, dk.d * 0.48, dk.x - dk.w * 0.38, room.floorY + bodyH * 0.52, dk.z, palette.woodDarkHex);
  // Center knee drawer apron
  addBox(woodParts, pedW * 0.9, 0.34 * s, dk.d * 0.44, dk.x, dk.topY - dk.topThickness - 0.17 * s, dk.z, palette.woodDarkHex);

  // Desk contact shadow
  shadows.push({
    x: dk.x + 0.25 * s,
    y: room.floorY + 0.02,
    z: dk.z,
    w: dk.w + 2.0 * s,
    h: dk.d + 2.0 * s,
    rotX: -Math.PI / 2,
    rotY: 0,
    rotZ: 0,
    color: '#000000',
  });

  // Green Banker's Lamp on far back-left corner of desk
  const lx = dk.x - 0.35 * s;
  const lz = dk.z - dk.d * 0.28;
  addCylinder(brassParts, 0.38 * s, 0.44 * s, 0.12 * s, 14, lx, dk.topY + 0.06 * s, lz, palette.brassHex);
  addCylinder(brassParts, 0.055 * s, 0.065 * s, 1.15 * s, 10, lx, dk.topY + 0.68 * s, lz, palette.brassHex);
  addCylinder(propsParts, 0.24 * s, 0.24 * s, 0.86 * s, 12, lx + 0.14 * s, dk.topY + 1.24 * s, lz, palette.bankerShadeHex, {
    rotX: Math.PI / 2,
    ambient: 0.95,
  });
  addSphere(propsParts, 0.12 * s, 8, 6, lx + 0.16 * s, dk.topY + 1.12 * s, lz, palette.pendantBulbHex, {
    ambient: 1.0,
    keyWeight: 0,
  });
  if (palette.bankerGlowOpacity > 0) {
    glows.push({
      x: lx + 0.48 * s,
      y: dk.topY + 0.02,
      z: lz + 0.22 * s,
      w: 3.4 * s,
      h: 3.4 * s,
      rotX: -Math.PI / 2,
      rotY: 0,
      rotZ: 0,
      color: palette.bankerGlowHex,
    });
  }

  // Stacked case folders on desk
  const fx = dk.x + 0.45 * s;
  const fz = dk.z - 0.55 * s;
  for (let i = 0; i < 3; i++) {
    addBox(
      propsParts,
      1.15 * s,
      0.06 * s,
      1.5 * s,
      fx + (i - 1) * 0.05 * s,
      dk.topY + 0.03 * s + i * 0.062 * s,
      fz + (i - 1) * 0.04 * s,
      palette.folderColors[i % palette.folderColors.length],
      { rotY: (i - 1) * 0.12 }
    );
  }
  // Loose fanned papers
  for (let i = 0; i < 3; i++) {
    addBox(
      propsParts,
      0.86 * s,
      0.015 * s,
      1.12 * s,
      dk.x + 0.3 * s + i * 0.16 * s,
      dk.topY + 0.01 * s + i * 0.016 * s,
      dk.z + 0.72 * s + i * 0.08 * s,
      palette.paperHex,
      { rotY: 0.24 - i * 0.2 }
    );
  }
  // Magnifying glass resting beside papers
  const mx = dk.x + 0.9 * s;
  const mz = dk.z + 1.05 * s;
  addTorus(brassParts, 0.2 * s, 0.03 * s, 8, 16, mx, dk.topY + 0.04 * s, mz, palette.brassHex, { rotX: Math.PI / 2 });
  addCylinder(woodParts, 0.032 * s, 0.04 * s, 0.48 * s, 8, mx - 0.3 * s, dk.topY + 0.04 * s, mz + 0.22 * s, palette.woodDarkHex, {
    rotZ: Math.PI / 2,
    rotY: 0.62,
  });
  // Coffee mug
  const cx = dk.x + 0.88 * s;
  const cz = dk.z - 1.45 * s;
  addCylinder(propsParts, 0.16 * s, 0.15 * s, 0.36 * s, 12, cx, dk.topY + 0.18 * s, cz, palette.mugHex);
  addTorus(propsParts, 0.09 * s, 0.022 * s, 6, 10, cx + 0.17 * s, dk.topY + 0.18 * s, cz, palette.mugHex, {
    rotZ: -Math.PI / 2,
    arc: Math.PI,
  });
  // Rotary phone silhouette on front edge of desk
  const px = dk.x - 0.35 * s;
  const pz = dk.z + 2.05 * s;
  addBevelBox(propsParts, 0.72 * s, 0.28 * s, 0.68 * s, 0.05 * s, px, dk.topY + 0.14 * s, pz, palette.phoneHex);
  addCylinder(brassParts, 0.18 * s, 0.18 * s, 0.04 * s, 12, px + 0.18 * s, dk.topY + 0.28 * s, pz, palette.chromeHex, {
    rotZ: -0.46,
  });
  addCylinder(propsParts, 0.065 * s, 0.065 * s, 0.78 * s, 8, px - 0.14 * s, dk.topY + 0.35 * s, pz, palette.phoneHex, {
    rotX: Math.PI / 2,
  });

  // ---------------------------------------------------------------------------
  // 5. WOODEN SWIVEL CHAIR (pulled aside, standing flush on floorY)
  // ---------------------------------------------------------------------------
  const chX = dk.chairX;
  const chZ = dk.chairZ;
  const chRot = dk.chairRotY;
  const seatY = room.floorY + 2.18 * s;
  // 4-star base feet resting directly on floorY
  for (let i = 0; i < 4; i++) {
    const a = chRot + (i * Math.PI) / 2 + 0.4;
    const fx2 = chX + Math.cos(a) * 0.52 * s;
    const fz2 = chZ + Math.sin(a) * 0.52 * s;
    addBox(woodParts, 0.96 * s, 0.14 * s, 0.14 * s, fx2, room.floorY + 0.1 * s, fz2, palette.woodDarkHex, {
      rotY: -a,
    });
    addCylinder(brassParts, 0.065 * s, 0.065 * s, 0.07 * s, 8, chX + Math.cos(a) * 0.92 * s, room.floorY + 0.035 * s, chZ + Math.sin(a) * 0.92 * s, palette.chromeHex);
  }
  addCylinder(brassParts, 0.1 * s, 0.14 * s, 1.98 * s, 10, chX, room.floorY + 1.15 * s, chZ, palette.chromeHex);
  addBevelBox(woodParts, 1.75 * s, 0.18 * s, 1.68 * s, 0.04 * s, chX, seatY, chZ, palette.woodBaseHex, { rotY: chRot });
  addBevelBox(propsParts, 1.54 * s, 0.16 * s, 1.48 * s, 0.04 * s, chX, seatY + 0.14 * s, chZ, palette.chairLeatherHex, { rotY: chRot });
  // Backrest shifted toward -localZ/right away from desk
  const bx = chX + Math.cos(chRot) * 0.72 * s;
  const bz = chZ - Math.sin(chRot) * 0.72 * s;
  addBox(woodParts, 0.16 * s, 1.85 * s, 0.16 * s, bx, seatY + 0.98 * s, bz - 0.5 * s, palette.woodBaseHex, { rotY: chRot });
  addBox(woodParts, 0.16 * s, 1.85 * s, 0.16 * s, bx, seatY + 0.98 * s, bz + 0.5 * s, palette.woodBaseHex, { rotY: chRot });
  addBevelBox(propsParts, 0.18 * s, 1.25 * s, 1.48 * s, 0.04 * s, bx, seatY + 1.52 * s, bz, palette.chairLeatherHex, { rotY: chRot });

  shadows.push({
    x: chX,
    y: room.floorY + 0.02,
    z: chZ,
    w: 2.8 * s,
    h: 2.8 * s,
    rotX: -Math.PI / 2,
    rotY: 0,
    rotZ: 0,
    color: '#000000',
  });

  // ---------------------------------------------------------------------------
  // 6. LEFT WALL WINDOW FRAME & SILL (recessed venetian blind glow)
  // ---------------------------------------------------------------------------
  const win = layout.window;
  const wf = 0.28 * s;
  addBox(woodParts, 0.26 * s, win.h + wf * 2, wf, room.left + 0.13 * s, win.y, win.z - win.w / 2 - wf / 2, palette.woodBaseHex);
  addBox(woodParts, 0.26 * s, win.h + wf * 2, wf, room.left + 0.13 * s, win.y, win.z + win.w / 2 + wf / 2, palette.woodBaseHex);
  addBox(woodParts, 0.26 * s, wf, win.w + wf * 2, room.left + 0.13 * s, win.y + win.h / 2 + wf / 2, win.z, palette.woodBaseHex);
  // Thick projecting wooden window sill
  addBevelBox(woodParts, 0.56 * s, 0.24 * s, win.w + wf * 2.4, 0.03 * s, room.left + 0.26 * s, win.y - win.h / 2 - 0.12 * s, win.z, palette.woodBaseHex);
  if (palette.windowGlowOpacity > 0) {
    glows.push({
      x: room.left + 0.12,
      y: win.y,
      z: win.z,
      w: win.w * 1.65,
      h: win.h * 1.55,
      rotX: 0,
      rotY: Math.PI / 2,
      rotZ: 0,
      color: palette.windowGlowHex,
    });
  }

  // ---------------------------------------------------------------------------
  // 7. RIGHT WALL FRAMED CITY MAP BORDER + EVIDENCE BOXES + COAT STAND
  // ---------------------------------------------------------------------------
  const mb = layout.rightWallBoard;
  const mf = 0.22 * s;
  addBox(woodParts, 0.18 * s, mb.h + mf * 2, mf, room.right - 0.09 * s, mb.y, mb.z - mb.w / 2 - mf / 2, palette.woodDarkHex);
  addBox(woodParts, 0.18 * s, mb.h + mf * 2, mf, room.right - 0.09 * s, mb.y, mb.z + mb.w / 2 + mf / 2, palette.woodDarkHex);
  addBox(woodParts, 0.18 * s, mf, mb.w + mf * 2, room.right - 0.09 * s, mb.y + mb.h / 2 + mf / 2, mb.z, palette.woodDarkHex);
  addBox(woodParts, 0.18 * s, mf, mb.w + mf * 2, room.right - 0.09 * s, mb.y - mb.h / 2 - mf / 2, mb.z, palette.woodDarkHex);

  // Stacked evidence boxes resting on floorY along right wall
  for (const box of layout.evidenceBoxes) {
    addBevelBox(propsParts, box.w, box.h, box.d, 0.03 * s, box.x, box.y, box.z, palette.boxCardboardHex, {
      rotY: box.rotY,
      bottomAo: 0.72,
    });
    // Cardboard overhanging lid + center label tape
    addBox(propsParts, box.w + 0.1 * s, 0.16 * s, box.d + 0.1 * s, box.x, box.y + box.h / 2 - 0.05 * s, box.z, palette.boxCardboardHex, {
      rotY: box.rotY,
    });
    addBox(propsParts, box.w * 0.42, box.h * 0.22, box.d + 0.12 * s, box.x, box.y + 0.04 * s, box.z, palette.boxTapeHex, {
      rotY: box.rotY,
    });
    if (Math.abs(box.y - box.h / 2 - room.floorY) < 0.05) {
      shadows.push({
        x: box.x,
        y: room.floorY + 0.02,
        z: box.z,
        w: box.w + 1.0 * s,
        h: box.d + 1.0 * s,
        rotX: -Math.PI / 2,
        rotY: 0,
        rotZ: box.rotY,
        color: '#000000',
      });
    }
  }

  // Coat stand with splayed tripod feet, hanging trench coat & fedora hat
  const cs = layout.coatStand;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.3;
    addBox(
      woodParts,
      1.15 * s,
      0.22 * s,
      0.18 * s,
      cs.x + Math.cos(a) * 0.56 * s,
      room.floorY + 0.12 * s,
      cs.z + Math.sin(a) * 0.56 * s,
      palette.woodDarkHex,
      { rotY: -a }
    );
    // Brass coat hook near top
    addBox(
      brassParts,
      0.34 * s,
      0.06 * s,
      0.06 * s,
      cs.x + Math.cos(a) * 0.24 * s,
      room.floorY + cs.height - 0.9 * s,
      cs.z + Math.sin(a) * 0.24 * s,
      palette.brassHex,
      { rotY: -a }
    );
  }
  addCylinder(woodParts, 0.11 * s, 0.16 * s, cs.height, 10, cs.x, room.floorY + cs.height / 2, cs.z, palette.woodBaseHex);
  // Hanging trench coat drape
  addCylinder(propsParts, 0.32 * s, 0.68 * s, cs.height * 0.48, 12, cs.x - 0.28 * s, room.floorY + cs.height * 0.62, cs.z + 0.18 * s, palette.coatHex, {
    rotZ: 0.08,
    bottomAo: 0.64,
  });
  // Fedora hat perched atop coat stand
  const hatY = room.floorY + cs.height;
  addCylinder(propsParts, 0.64 * s, 0.68 * s, 0.06 * s, 14, cs.x, hatY + 0.02 * s, cs.z, palette.hatHex);
  addCylinder(propsParts, 0.28 * s, 0.38 * s, 0.42 * s, 14, cs.x, hatY + 0.24 * s, cs.z, palette.hatHex);
  shadows.push({
    x: cs.x,
    y: room.floorY + 0.02,
    z: cs.z,
    w: 2.8 * s,
    h: 2.8 * s,
    rotX: -Math.PI / 2,
    rotY: 0,
    rotZ: 0,
    color: '#000000',
  });

  // ---------------------------------------------------------------------------
  // 8. WALL CLOCK (static bezel) + BACK WALL OFFICE DOOR + PENDANT LAMP
  // ---------------------------------------------------------------------------
  addTorus(woodParts, layout.clock.radius + 0.08 * s, 0.1 * s, 8, 24, layout.clock.x, layout.clock.y, layout.clock.z, palette.woodDarkHex);
  addCylinder(brassParts, 0.06 * s, 0.06 * s, 0.1 * s, 10, layout.clock.x, layout.clock.y, layout.clock.z + 0.04 * s, palette.brassHex, { rotX: Math.PI / 2 });

  // Paneled office door on camera-side back wall
  const dr = layout.backDoor;
  addBox(woodParts, dr.w + 0.56 * s, dr.h + 0.38 * s, 0.24 * s, dr.x, dr.y + 0.1 * s, dr.z, palette.woodDarkHex);
  addBox(woodParts, dr.w, dr.h, 0.14 * s, dr.x, dr.y, dr.z - 0.1 * s, palette.doorHex);
  // Frosted transom glass window above door
  addBox(propsParts, dr.w * 0.86, dr.h * 0.14, 0.08 * s, dr.x, room.floorY + dr.h + 0.65 * s, dr.z - 0.08 * s, palette.windowSkyBottomHex, {
    ambient: 0.9,
  });
  addSphere(brassParts, 0.16 * s, 10, 8, dr.x - dr.w * 0.38, dr.y - 0.4 * s, dr.z - 0.28 * s, palette.brassHex);

  // Overhead pendant lamp centered strictly above board frame
  const p = layout.pendant;
  const cordH = Math.max(0.3, p.cordTopY - p.shadeY - p.shadeHeight * 0.5);
  addCylinder(brassParts, 0.34 * s, 0.42 * s, 0.14 * s, 14, p.x, p.cordTopY - 0.07 * s, p.z, palette.cabinetDarkHex);
  addCylinder(brassParts, 0.032 * s, 0.032 * s, cordH, 8, p.x, p.cordTopY - cordH / 2, p.z, palette.cabinetDarkHex);
  addCylinder(propsParts, p.shadeRadius * 0.28, p.shadeRadius, p.shadeHeight, 18, p.x, p.shadeY, p.z, palette.pendantShadeHex, {
    openEnded: true,
    ambient: 0.88,
  });
  addCylinder(brassParts, p.shadeRadius * 0.26, p.shadeRadius * 0.26, 0.24 * s, 12, p.x, p.shadeY + p.shadeHeight * 0.46, p.z, palette.brassHex);

  // Overhead warm glow pool on main wall behind board + soft board contact shadow
  shadows.push({
    x: room.centerX,
    y: (layout.frameOuterBounds.top + layout.frameOuterBounds.bottom) / 2 - 0.28 * s,
    z: wallZ + 0.04,
    w: layout.frameOuterBounds.width + 2.8 * s,
    h: layout.frameOuterBounds.height + 2.4 * s,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    color: '#000000',
  });

  if (palette.pendantPoolOpacity > 0) {
    glows.push({
      x: p.x,
      y: Math.min(room.ceilingY - 0.2, layout.frameOuterBounds.top + 1.8 * s),
      z: wallZ + 0.06,
      w: Math.max(layout.frameOuterBounds.width * 1.15, 14 * s),
      h: Math.max(layout.frameOuterBounds.height * 0.9, 8 * s),
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      color: palette.pendantPoolHex,
    });
  }

  const woodGeo = mergeColoredParts(woodParts);
  const propsGeo = mergeColoredParts(propsParts);
  const brassGeo = mergeColoredParts(brassParts);

  // Keep pendant glow halo strictly between shade mouth and above frameTop so ZERO cone haze crosses the board
  const shadeBottomY = p.shadeY - p.shadeHeight * 0.5;
  const coneGapToFrame = Math.max(0.35, shadeBottomY - layout.frameOuterBounds.top - 0.08 * s);
  const coneHeight = Math.min(1.55 * s, coneGapToFrame);

  return {
    woodGeo,
    propsGeo,
    brassGeo,
    books,
    shadows,
    glows,
    pendantBulbPos: [p.x, p.shadeY - p.shadeHeight * 0.28, p.z],
    pendantConePos: [p.x, shadeBottomY - coneHeight / 2, p.z],
    pendantConeSize: {
      rt: p.shadeRadius * 0.86,
      rb: p.shadeRadius * 1.48,
      h: coneHeight,
    },
    dispose: () => {
      woodGeo.dispose();
      propsGeo.dispose();
      brassGeo.dispose();
    },
  };
}
