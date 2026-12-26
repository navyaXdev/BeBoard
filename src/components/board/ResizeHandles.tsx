import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { useBoardStore } from '../../store/useBoardStore';
import {
  FRAME_DEPTH,
  FRAME_OVERLAP,
  FRAME_WIDTH,
  type HandleId,
  getBoardDimensions,
} from '../../types/board';
import { FLOATING_TOOLBAR_Z_INDEX_RANGE } from '../../utils/floatingToolbar';

interface HandleDef {
  id: HandleId;
  x: number;
  y: number;
  isCorner: boolean;
  isVerticalEdge: boolean;
  cursor: string;
}

const Z_PLANE = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

export function ResizeHandles() {
  const bounds = useBoardStore((s) => s.bounds);
  const draggingHandle = useBoardStore((s) => s.draggingHandle);
  const startDrag = useBoardStore((s) => s.startDrag);
  const updateDragToWorldPoint = useBoardStore((s) => s.updateDragToWorldPoint);
  const endDrag = useBoardStore((s) => s.endDrag);

  const [hoveredHandle, setHoveredHandle] = useState<HandleId | null>(null);

  const { camera, gl } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const intersectPoint = useMemo(() => new THREE.Vector3(), []);

  const { width, height, centerX, centerY } = getBoardDimensions(bounds);

  // Outer perimeter of the wooden frame where handles sit
  const outerOffset = FRAME_WIDTH - FRAME_OVERLAP + 0.14;
  const leftX = bounds.left - outerOffset;
  const rightX = bounds.right + outerOffset;
  const topY = bounds.top + outerOffset;
  const bottomY = bounds.bottom - outerOffset;

  const handles: HandleDef[] = [
    { id: 'n', x: centerX, y: topY, isCorner: false, isVerticalEdge: false, cursor: 'ns-resize' },
    { id: 's', x: centerX, y: bottomY, isCorner: false, isVerticalEdge: false, cursor: 'ns-resize' },
    { id: 'e', x: rightX, y: centerY, isCorner: false, isVerticalEdge: true, cursor: 'ew-resize' },
    { id: 'w', x: leftX, y: centerY, isCorner: false, isVerticalEdge: true, cursor: 'ew-resize' },
    { id: 'nw', x: leftX, y: topY, isCorner: true, isVerticalEdge: false, cursor: 'nwse-resize' },
    { id: 'se', x: rightX, y: bottomY, isCorner: true, isVerticalEdge: false, cursor: 'nwse-resize' },
    { id: 'ne', x: rightX, y: topY, isCorner: true, isVerticalEdge: false, cursor: 'nesw-resize' },
    { id: 'sw', x: leftX, y: bottomY, isCorner: true, isVerticalEdge: false, cursor: 'nesw-resize' },
  ];

  // Manage cursor styling cleanly for hover and active drag
  useEffect(() => {
    const activeId = draggingHandle ?? hoveredHandle;
    if (!activeId) {
      document.body.style.cursor = '';
      return;
    }
    const def = handles.find((h) => h.id === activeId);
    document.body.style.cursor = def?.cursor ?? '';
    return () => {
      document.body.style.cursor = '';
    };
  }, [draggingHandle, hoveredHandle]);

  // Global pointer tracking while dragging a handle (works reliably with mouse & touch)
  useEffect(() => {
    if (!draggingHandle) return;

    const handlePointerMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(Z_PLANE, intersectPoint)) {
        updateDragToWorldPoint(intersectPoint.x, intersectPoint.y);
      }
    };

    const handlePointerUp = () => {
      endDrag();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [draggingHandle, gl, camera, raycaster, ndc, intersectPoint, updateDragToWorldPoint, endDrag]);

  const handlePointerDown = (id: HandleId) => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    startDrag(id);
  };

  // Scale handle footprint mildly with board size so handles stay comfortable even on a 60x40 wall
  const scaleFactor = Math.max(1, Math.min(1.85, Math.max(width, height) / 22));
  const handleZ = FRAME_DEPTH * 0.12;

  const activeHandleDef = draggingHandle ? handles.find((h) => h.id === draggingHandle) : null;

  return (
    <group name="resize-handles">
      {handles.map((h) => {
        const isDragging = draggingHandle === h.id;
        const isHovered = hoveredHandle === h.id;
        const active = isDragging || isHovered;

        const barLength = 1.45 * scaleFactor;
        const cornerSize = 0.34 * scaleFactor;

        const glowColor = isDragging ? '#DFC086' : isHovered ? '#C9A46A' : '#B08D57';
        const emissiveIntensity = isDragging ? 2.6 : isHovered ? 1.85 : 0.95;

        return (
          <group key={h.id} position={[h.x, h.y, handleZ]}>
            {/* Generous invisible hit volume for effortless mouse & touch grabbing */}
            <mesh
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredHandle(h.id);
              }}
              onPointerOut={(e) => {
                e.stopPropagation();
                setHoveredHandle((prev) => (prev === h.id ? null : prev));
              }}
              onPointerDown={handlePointerDown(h.id)}
            >
              <boxGeometry
                args={
                  h.isCorner
                    ? [cornerSize * 2.4, cornerSize * 2.4, 0.55]
                    : h.isVerticalEdge
                      ? [0.68 * scaleFactor, barLength * 1.45, 0.55]
                      : [barLength * 1.45, 0.68 * scaleFactor, 0.55]
                }
              />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>

            {h.isCorner ? (
              <group scale={active ? 1.18 : 1}>
                {/* Corner dark anodized housing */}
                <mesh castShadow>
                  <boxGeometry args={[cornerSize, cornerSize, 0.16]} />
                  <meshStandardMaterial color="#18221e" roughness={0.35} metalness={0.8} />
                </mesh>
                {/* Glowing emerald core diamond/node */}
                <mesh position={[0, 0, 0.04]} rotation={[0, 0, Math.PI / 4]}>
                  <boxGeometry args={[cornerSize * 0.62, cornerSize * 0.62, 0.11]} />
                  <meshStandardMaterial
                    color={glowColor}
                    emissive={glowColor}
                    emissiveIntensity={emissiveIntensity}
                    roughness={0.2}
                    metalness={0.3}
                  />
                </mesh>
              </group>
            ) : (
              <group
                rotation={[0, 0, h.isVerticalEdge ? Math.PI / 2 : 0]}
                scale={active ? [1.08, 1.2, 1.15] : [1, 1, 1]}
              >
                {/* Edge grip anodized casing */}
                <mesh castShadow>
                  <boxGeometry args={[barLength, 0.17 * scaleFactor, 0.14]} />
                  <meshStandardMaterial color="#16201c" roughness={0.38} metalness={0.78} />
                </mesh>
                {/* Glowing inset light strip */}
                <mesh position={[0, 0, 0.03]}>
                  <boxGeometry args={[barLength * 0.86, 0.075 * scaleFactor, 0.1]} />
                  <meshStandardMaterial
                    color={glowColor}
                    emissive={glowColor}
                    emissiveIntensity={emissiveIntensity}
                    roughness={0.18}
                    metalness={0.25}
                  />
                </mesh>
              </group>
            )}
          </group>
        );
      })}

      {/* Live world-unit dimensions readout floating beside the active drag handle */}
      {activeHandleDef && (
        <Html
          position={[activeHandleDef.x, activeHandleDef.y + 0.75 * scaleFactor, 0.45]}
          center
          zIndexRange={FLOATING_TOOLBAR_Z_INDEX_RANGE}
          style={{ pointerEvents: 'none' }}
        >
          <div className="hud-brass-label whitespace-nowrap rounded-[3px] px-2.5 py-1 font-hud-data text-xs font-bold tracking-wide">
            {width} × {height} u
          </div>
        </Html>
      )}
    </group>
  );
}
