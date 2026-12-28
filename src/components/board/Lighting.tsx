import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { BOARD_DEPTH, WALL_GAP, getBoardDimensions } from '../../types/board';
import { getWallTextures } from '../../utils/textures';

interface LightingProps {
  /** Render the legacy dark plaster wall and background color (used by DrawingMaterialsDialog preview). */
  includeBackdrop?: boolean;
}

function LegacyWallBackdrop({
  centerX,
  centerY,
  wallZ,
}: {
  centerX: number;
  centerY: number;
  wallZ: number;
}) {
  const gl = useThree((s) => s.gl);
  const wallTextures = useMemo(() => {
    const maxAniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
    return getWallTextures(maxAniso);
  }, [gl]);

  return (
    <>
      <color attach="background" args={['#060908']} />
      {/* Matte plaster wall behind the board receiving soft shadows */}
      <mesh position={[centerX, centerY, wallZ]} receiveShadow>
        <planeGeometry args={[280, 190]} />
        <meshStandardMaterial
          map={wallTextures.map}
          roughnessMap={wallTextures.roughnessMap}
          bumpMap={wallTextures.bumpMap}
          bumpScale={0.015}
          roughness={0.94}
          metalness={0.02}
        />
      </mesh>
    </>
  );
}

export function Lighting({ includeBackdrop = true }: LightingProps = {}) {
  const bounds = useBoardStore((s) => s.bounds);
  const { width, height, centerX, centerY } = getBoardDimensions(bounds);

  const keyLightRef = useRef<THREE.DirectionalLight>(null);
  const spotLightRef = useRef<THREE.SpotLight>(null);

  const keyTarget = useMemo(() => new THREE.Object3D(), []);
  const spotTarget = useMemo(() => new THREE.Object3D(), []);

  // Keep shadow frustum & spotlight aimed tightly at the board's current bounds
  useEffect(() => {
    keyTarget.position.set(centerX, centerY, -BOARD_DEPTH);
    keyTarget.updateMatrixWorld();

    spotTarget.position.set(centerX, centerY, 0);
    spotTarget.updateMatrixWorld();

    const dirLight = keyLightRef.current;
    if (dirLight) {
      const padX = Math.max(5, width * 0.18);
      const padY = Math.max(4, height * 0.22);
      const halfW = width / 2 + padX;
      const halfH = height / 2 + padY;

      dirLight.shadow.camera.left = -halfW;
      dirLight.shadow.camera.right = halfW;
      dirLight.shadow.camera.top = halfH;
      dirLight.shadow.camera.bottom = -halfH;
      dirLight.shadow.camera.near = 1;
      dirLight.shadow.camera.far = 70;
      dirLight.shadow.camera.updateProjectionMatrix();
    }
  }, [centerX, centerY, width, height, keyTarget, spotTarget]);

  const wallZ = -BOARD_DEPTH - WALL_GAP;
  const keyDistanceZ = Math.max(18, Math.max(width, height) * 0.65);

  return (
    <group name="lighting-environment">
      {includeBackdrop && (
        <LegacyWallBackdrop centerX={centerX} centerY={centerY} wallZ={wallZ} />
      )}

      {/* Subtle cool-slate ambient fill + ceiling/floor hemisphere bounce */}
      <ambientLight color="#b3cec2" intensity={0.36} />
      <hemisphereLight args={['#f5e6cf', '#0a100d', 0.42]} />

      {/* Targets added to scene graph */}
      <primitive object={keyTarget} />
      <primitive object={spotTarget} />

      {/* Primary warm key light from top-front-left casting soft wall shadows */}
      <directionalLight
        ref={keyLightRef}
        target={keyTarget}
        position={[centerX - width * 0.16, bounds.top + 8 + height * 0.22, keyDistanceZ]}
        color="#ffefd4"
        intensity={2.15}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-bias={-0.00025}
        shadow-normalBias={0.025}
      />

      {/* Focused warm overhead interrogation spotlight for dramatic vignette falloff */}
      <spotLight
        ref={spotLightRef}
        target={spotTarget}
        position={[centerX, bounds.top + 6 + height * 0.25, 11 + width * 0.22]}
        color="#ffe2b8"
        intensity={2.4}
        angle={0.78}
        penumbra={0.88}
        decay={0.75}
        distance={160}
      />

      {/* Subtle cool emerald-tinted rim light from lower-right to catch bevelled wood & chalk tray */}
      <directionalLight
        position={[centerX + width * 0.45, bounds.bottom - 5, 9]}
        color="#7cb8a2"
        intensity={0.42}
      />
    </group>
  );
}
