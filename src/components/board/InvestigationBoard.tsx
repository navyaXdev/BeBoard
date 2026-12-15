import { Suspense } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Board } from './Board';
import { Frame } from './Frame';
import { ResizeHandles } from './ResizeHandles';
import { StickyNotesLayer } from './StickyNotesLayer';
import { Lighting } from './Lighting';
import { CameraRig } from './CameraRig';
import { useNotesStore } from '../../store/useNotesStore';

export function InvestigationBoard() {
  const clearSelection = useNotesStore((s) => s.clearSelection);

  return (
    <div className="relative h-full w-full">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ fov: 44, near: 0.1, far: 350, position: [3.4, -1.6, 17.5] }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.05,
        }}
        onPointerMissed={() => clearSelection()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Suspense fallback={null}>
          <Lighting />
          <Board />
          <Frame />
          <StickyNotesLayer />
          <ResizeHandles />
          <CameraRig />
        </Suspense>
      </Canvas>
    </div>
  );
}
