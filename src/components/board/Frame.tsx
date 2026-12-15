import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import {
  BOARD_DEPTH,
  FRAME_DEPTH,
  FRAME_OVERLAP,
  FRAME_WIDTH,
  getBoardDimensions,
} from '../../types/board';
import { getWoodTextures } from '../../utils/textures';

const WOOD_TILE_UNITS = 3.2;

/**
 * Builds a bevelled wooden rail geometry of unit length 1 along the X-axis,
 * centered at X=0, with an architectural chamfered cross-section in YZ.
 */
function createBevelledRailGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const halfW = FRAME_WIDTH / 2;
  const frontZ = FRAME_DEPTH - BOARD_DEPTH - 0.04;
  const backZ = -BOARD_DEPTH - 0.04;
  const bevel = 0.065;

  // Cross-section in XY of the Shape (which after extrusion along Z we rotate to run along X)
  shape.moveTo(-halfW, backZ);
  shape.lineTo(halfW, backZ);
  shape.lineTo(halfW, frontZ - bevel);
  shape.lineTo(halfW - bevel, frontZ);
  shape.lineTo(-halfW + bevel, frontZ);
  shape.lineTo(-halfW, frontZ - bevel);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 1,
  });

  // Center along extrusion axis Z [-0.5, 0.5], then orient so:
  // X = rail length [-0.5..0.5], Y = rail width [-halfW..halfW], Z = rail depth [backZ..frontZ]
  geom.translate(0, 0, -0.5);
  geom.rotateX(Math.PI / 2);
  geom.rotateZ(Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a fixed-size bevelled corner block so corners keep constant dimensions and clean joints.
 */
function createCornerBlockGeometry(): THREE.BufferGeometry {
  const w = FRAME_WIDTH;
  const d = FRAME_DEPTH;
  const shape = new THREE.Shape();
  const hw = w / 2;
  const bevel = 0.05;

  shape.moveTo(-hw + bevel, -hw);
  shape.lineTo(hw - bevel, -hw);
  shape.lineTo(hw, -hw + bevel);
  shape.lineTo(hw, hw - bevel);
  shape.lineTo(hw - bevel, hw);
  shape.lineTo(-hw + bevel, hw);
  shape.lineTo(-hw, hw - bevel);
  shape.lineTo(-hw, -hw + bevel);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: d - 0.08,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  geom.translate(0, 0, -(BOARD_DEPTH + 0.01));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a unit-length wooden chalk tray cross-section extruded along X.
 */
function createChalkTrayGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Cross-section in (Z, Y) then rotated along X:
  // Back touches bottom rail front face, extends forward (+Z) with a recessed groove and front lip
  shape.moveTo(0, -0.09);
  shape.lineTo(0.34, -0.09);
  shape.lineTo(0.38, -0.04);
  shape.lineTo(0.38, 0.09);
  shape.lineTo(0.31, 0.09);
  shape.lineTo(0.28, 0.01);
  shape.lineTo(0.06, 0.01);
  shape.lineTo(0.04, 0.07);
  shape.lineTo(0, 0.07);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
  });
  geom.translate(0, 0, -0.5);
  geom.rotateY(-Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

function updateRailUvs(geom: THREE.BufferGeometry, length: number) {
  const pos = geom.attributes.position as THREE.BufferAttribute;
  const norm = geom.attributes.normal as THREE.BufferAttribute;
  const uv = geom.attributes.uv as THREE.BufferAttribute;
  const repeatX = length / WOOD_TILE_UNITS;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));

    if (nx > 0.7) {
      uv.setXY(i, y / WOOD_TILE_UNITS, z / WOOD_TILE_UNITS);
    } else {
      uv.setXY(i, (x + 0.5) * repeatX, (y + z) * 1.4);
    }
  }
  uv.needsUpdate = true;
}

export function Frame() {
  const bounds = useBoardStore((s) => s.bounds);
  const gl = useThree((s) => s.gl);
  const { width, height, centerX, centerY } = getBoardDimensions(bounds);

  const woodTextures = useMemo(() => {
    const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
    return getWoodTextures(maxAniso);
  }, [gl]);

  // Separate lightweight geometries for the 4 rails & tray so UV scaling never stretches wood grain
  const topGeom = useMemo(() => createBevelledRailGeometry(), []);
  const bottomGeom = useMemo(() => createBevelledRailGeometry(), []);
  const leftGeom = useMemo(() => createBevelledRailGeometry(), []);
  const rightGeom = useMemo(() => createBevelledRailGeometry(), []);
  const trayGeom = useMemo(() => createChalkTrayGeometry(), []);
  const cornerGeom = useMemo(() => createCornerBlockGeometry(), []);

  const horizontalSpan = Math.max(1, width - FRAME_OVERLAP * 2);
  const verticalSpan = Math.max(1, height - FRAME_OVERLAP * 2);
  const trayWidth = Math.max(3.6, Math.min(width * 0.76, width - 1.2));

  const topMeshRef = useRef<THREE.Mesh>(null);

  useLayoutEffect(() => {
    updateRailUvs(topGeom, horizontalSpan);
    updateRailUvs(bottomGeom, horizontalSpan);
    updateRailUvs(leftGeom, verticalSpan);
    updateRailUvs(rightGeom, verticalSpan);
    updateRailUvs(trayGeom, trayWidth);
  }, [topGeom, bottomGeom, leftGeom, rightGeom, trayGeom, horizontalSpan, verticalSpan, trayWidth]);

  const topRailY = bounds.top + FRAME_WIDTH / 2 - FRAME_OVERLAP;
  const bottomRailY = bounds.bottom - FRAME_WIDTH / 2 + FRAME_OVERLAP;
  const leftRailX = bounds.left - FRAME_WIDTH / 2 + FRAME_OVERLAP;
  const rightRailX = bounds.right + FRAME_WIDTH / 2 - FRAME_OVERLAP;

  const frontLipZ = FRAME_DEPTH - BOARD_DEPTH - 0.04;
  const cornerFrontZ = -(BOARD_DEPTH + 0.01) + (FRAME_DEPTH - 0.08) + 0.04;
  const trayY = bottomRailY - 0.06;
  const trayZ = frontLipZ - 0.01;

  const corners: Array<{ key: string; x: number; y: number }> = [
    { key: 'nw', x: leftRailX, y: topRailY },
    { key: 'ne', x: rightRailX, y: topRailY },
    { key: 'sw', x: leftRailX, y: bottomRailY },
    { key: 'se', x: rightRailX, y: bottomRailY },
  ];

  return (
    <group name="board-frame">
      {/* Top horizontal rail */}
      <mesh
        ref={topMeshRef}
        geometry={topGeom}
        position={[centerX, topRailY, 0]}
        scale={[horizontalSpan, 1, 1]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          map={woodTextures.map}
          roughnessMap={woodTextures.roughnessMap}
          bumpMap={woodTextures.bumpMap}
          bumpScale={0.014}
          roughness={0.72}
          metalness={0.05}
        />
      </mesh>

      {/* Bottom horizontal rail */}
      <mesh
        geometry={bottomGeom}
        position={[centerX, bottomRailY, 0]}
        scale={[horizontalSpan, 1, 1]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          map={woodTextures.map}
          roughnessMap={woodTextures.roughnessMap}
          bumpMap={woodTextures.bumpMap}
          bumpScale={0.014}
          roughness={0.72}
          metalness={0.05}
        />
      </mesh>

      {/* Left vertical rail */}
      <mesh
        geometry={leftGeom}
        position={[leftRailX, centerY, 0]}
        rotation={[0, 0, Math.PI / 2]}
        scale={[verticalSpan, 1, 1]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          map={woodTextures.map}
          roughnessMap={woodTextures.roughnessMap}
          bumpMap={woodTextures.bumpMap}
          bumpScale={0.014}
          roughness={0.72}
          metalness={0.05}
        />
      </mesh>

      {/* Right vertical rail */}
      <mesh
        geometry={rightGeom}
        position={[rightRailX, centerY, 0]}
        rotation={[0, 0, Math.PI / 2]}
        scale={[verticalSpan, 1, 1]}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          map={woodTextures.map}
          roughnessMap={woodTextures.roughnessMap}
          bumpMap={woodTextures.bumpMap}
          bumpScale={0.014}
          roughness={0.72}
          metalness={0.05}
        />
      </mesh>

      {/* Fixed-size bevelled wooden corner joints + subtle dark-brass corner plates */}
      {corners.map((c) => (
        <group key={c.key} position={[c.x, c.y, 0]}>
          <mesh geometry={cornerGeom} castShadow receiveShadow>
            <meshStandardMaterial
              map={woodTextures.map}
              roughnessMap={woodTextures.roughnessMap}
              bumpMap={woodTextures.bumpMap}
              bumpScale={0.016}
              color="#c8b8a8"
              roughness={0.68}
              metalness={0.08}
            />
          </mesh>
          {/* Dark brushed-metal corner joinery rivet flush on corner block */}
          <mesh position={[0, 0, cornerFrontZ + 0.006]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.042, 0.042, 0.016, 16]} />
            <meshStandardMaterial color="#706246" roughness={0.42} metalness={0.82} />
          </mesh>
        </group>
      ))}

      {/* Bottom wooden chalk tray */}
      <group position={[centerX, trayY, trayZ]}>
        <mesh
          geometry={trayGeom}
          scale={[trayWidth, 1, 1]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            map={woodTextures.map}
            roughnessMap={woodTextures.roughnessMap}
            bumpMap={woodTextures.bumpMap}
            bumpScale={0.012}
            roughness={0.68}
            metalness={0.05}
          />
        </mesh>

        {/* Physical felt board eraser resting in the chalk tray */}
        <group position={[-trayWidth * 0.24, 0.055, 0.17]} rotation={[0, 0.08, 0]}>
          <mesh position={[0, 0.025, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.56, 0.05, 0.16]} />
            <meshStandardMaterial color="#3c2618" roughness={0.62} metalness={0.05} />
          </mesh>
          <mesh position={[0, -0.01, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.56, 0.025, 0.16]} />
            <meshStandardMaterial color="#1f2321" roughness={0.95} />
          </mesh>
        </group>

        {/* Two matte chalk sticks resting in the tray */}
        <mesh
          position={[trayWidth * 0.18, 0.032, 0.18]}
          rotation={[0, 0.04, Math.PI / 2]}
          castShadow
        >
          <cylinderGeometry args={[0.02, 0.022, 0.34, 10]} />
          <meshStandardMaterial color="#e8eae4" roughness={0.96} />
        </mesh>
        <mesh
          position={[trayWidth * 0.23, 0.032, 0.15]}
          rotation={[0, -0.11, Math.PI / 2]}
          castShadow
        >
          <cylinderGeometry args={[0.02, 0.02, 0.28, 10]} />
          <meshStandardMaterial color="#b4d6c4" roughness={0.96} />
        </mesh>
      </group>
    </group>
  );
}
