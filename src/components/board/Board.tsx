import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { useArrowsStore } from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';
import { useViewerStore } from '../../store/useViewerStore';
import {
  BOARD_DEPTH,
  WALL_GAP,
  getBoardDimensions,
} from '../../types/board';
import { clearAllBoardSelections } from '../../utils/selectionConsistency';
import { canCreateTextBoxOnBoardDoubleClick } from '../../utils/textBoxBounds';
import { getBoardTextures, getWhiteboardTextures } from '../../utils/textures';

const TILE_WORLD_SIZE = 4.0;

const GRID_VERTEX_SHADER = /* glsl */ `
  varying vec2 vWorldPos;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xy;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const GRID_FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vWorldPos;
  uniform float uOpacity;
  uniform float uIsWhiteboard;

  float gridLine(vec2 coord, float spacing, float thickness) {
    vec2 p = coord / spacing;
    vec2 grid = abs(fract(p - 0.5) - 0.5) / fwidth(p);
    float line = min(grid.x, grid.y);
    return 1.0 - smoothstep(0.0, thickness, line);
  }

  void main() {
    // Sub-grid every 0.25 units (fades cleanly when zoomed out), major grid every 1 unit, section grid every 4 units
    float sub = gridLine(vWorldPos, 0.25, 1.15) * 0.18;
    float major = gridLine(vWorldPos, 1.0, 1.25) * 0.52;
    float section = gridLine(vWorldPos, 4.0, 1.55) * 0.85;

    // Subtle crosshair intersections every 4 units
    vec2 secCell = abs(fract(vWorldPos / 4.0 - 0.5) - 0.5) * 4.0;
    float crossMask = step(max(secCell.x, secCell.y), 0.14);
    float crossHair = max(
      1.0 - smoothstep(0.0, 1.4, abs(secCell.x) / fwidth(vWorldPos.x)),
      1.0 - smoothstep(0.0, 1.4, abs(secCell.y) / fwidth(vWorldPos.y))
    ) * crossMask * 0.65;

    float alpha = max(max(sub, major), max(section, crossHair)) * uOpacity;
    if (alpha < 0.004) discard;

    vec3 chalkGridColor = mix(vec3(0.45, 0.78, 0.64), vec3(0.72, 0.94, 0.84), clamp(section + crossHair, 0.0, 1.0));
    vec3 whiteGridColor = mix(vec3(0.46, 0.55, 0.64), vec3(0.24, 0.34, 0.45), clamp(section + crossHair, 0.0, 1.0));
    vec3 gridColor = mix(chalkGridColor, whiteGridColor, uIsWhiteboard);
    gl_FragColor = vec4(gridColor, alpha);
  }
`;

export function Board() {
  const bounds = useBoardStore((s) => s.bounds);
  const showGrid = useBoardStore((s) => s.showGrid);
  const boardType = useBoardStore((s) => s.boardType);
  const isWhiteboard = boardType === 'whiteboard';
  const gl = useThree((s) => s.gl);

  const { width, height, centerX, centerY } = getBoardDimensions(bounds);

  const textures = useMemo(() => {
    const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
    return isWhiteboard ? getWhiteboardTextures(maxAniso) : getBoardTextures(maxAniso);
  }, [gl, isWhiteboard]);

  const frontGeomRef = useRef<THREE.PlaneGeometry>(null);

  // World-space UV mapping on the front face ensures textures tile cleanly and never stretch or slide
  useLayoutEffect(() => {
    const geom = frontGeomRef.current;
    if (!geom) return;
    const uv = geom.attributes.uv as THREE.BufferAttribute;
    const uLeft = bounds.left / TILE_WORLD_SIZE;
    const uRight = bounds.right / TILE_WORLD_SIZE;
    const vTop = bounds.top / TILE_WORLD_SIZE;
    const vBottom = bounds.bottom / TILE_WORLD_SIZE;

    // PlaneGeometry vertex order: top-left, top-right, bottom-left, bottom-right
    uv.setXY(0, uLeft, vTop);
    uv.setXY(1, uRight, vTop);
    uv.setXY(2, uLeft, vBottom);
    uv.setXY(3, uRight, vBottom);
    uv.needsUpdate = true;
  }, [bounds]);

  const gridMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: GRID_VERTEX_SHADER,
        fragmentShader: GRID_FRAGMENT_SHADER,
        uniforms: {
          uOpacity: { value: 0.24 },
          uIsWhiteboard: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
      }),
    []
  );

  useLayoutEffect(() => {
    gridMaterial.uniforms.uIsWhiteboard.value = isWhiteboard ? 1 : 0;
    gridMaterial.uniforms.uOpacity.value = isWhiteboard ? 0.2 : 0.24;
  }, [gridMaterial, isWhiteboard]);

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    const boardState = useBoardStore.getState();
    const notesState = useNotesStore.getState();
    const photosState = usePhotosStore.getState();
    const docsState = useDocumentsStore.getState();
    const ropesState = useRopesStore.getState();
    const shapesState = useShapesStore.getState();
    const arrowsState = useArrowsStore.getState();
    const tbState = useTextBoxesStore.getState();

    const isDraggingAny =
      boardState.draggingHandle !== null ||
      notesState.draggingNoteId !== null ||
      photosState.draggingPhotoId !== null ||
      photosState.resizingPhotoId !== null ||
      docsState.draggingDocumentId !== null ||
      docsState.resizingDocumentId !== null ||
      shapesState.draggingShapeId !== null ||
      shapesState.transformingShapeId !== null ||
      arrowsState.draggingArrowId !== null ||
      arrowsState.editingNodeRef !== null ||
      arrowsState.interactionMode === 'create' ||
      arrowsState.interactionMode === 'add-branch' ||
      tbState.draggingTextBoxId !== null ||
      ropesState.isRopeDragging;

    // R3F `intersections` includes interactive meshes (notes/photos/docs/ropes/handles/textboxes)
    // sorted nearest-first; frame overlap perimeter is additionally excluded in the guard.
    const isPrimaryBoardHit =
      e.intersections.length === 0 || e.intersections[0]?.object === e.object;

    if (
      !canCreateTextBoxOnBoardDoubleClick({
        deltaPx: e.delta,
        isPrimaryBoardHit,
        x: e.point.x,
        y: e.point.y,
        bounds: boardState.bounds,
        isViewerOpen: useViewerStore.getState().activeViewer !== null,
        ropeMode: ropesState.ropeMode,
        isDraggingAny,
      })
    ) {
      return;
    }

    e.stopPropagation();
    notesState.clearSelection();
    photosState.clearPhotoSelection();
    docsState.clearDocumentSelection();
    ropesState.selectRope(null);
    shapesState.clearShapeSelection();
    arrowsState.clearArrowSelection();
    tbState.createTextBoxAt(e.point.x, e.point.y, boardState.bounds);
  };

  const handleEmptyBoardClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return;
    if (e.ctrlKey || e.metaKey) return;
    clearAllBoardSelections();
  };

  // Mounting cleat bars on the back of the board so deep angles reveal realistic wall attachment
  const cleatWidth = Math.max(4, width - 2.4);
  const cleatOffsetY = Math.max(1.2, height * 0.28);

  return (
    <group name="investigation-board">
      {/* Solid 3D board core slab (front face sits at z = 0) */}
      <mesh
        position={[centerX, centerY, -BOARD_DEPTH / 2]}
        scale={[width, height, BOARD_DEPTH]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          color={isWhiteboard ? '#cbd1d6' : '#131917'}
          roughness={isWhiteboard ? 0.45 : 0.88}
          metalness={isWhiteboard ? 0.28 : 0.06}
        />
      </mesh>

      {/* Subtle rear mounting cleats connecting board to the wall */}
      <mesh
        position={[centerX, centerY + cleatOffsetY, -BOARD_DEPTH - WALL_GAP / 2]}
        scale={[cleatWidth, 0.32, WALL_GAP]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#181c1a" roughness={0.75} metalness={0.35} />
      </mesh>
      <mesh
        position={[centerX, centerY - cleatOffsetY, -BOARD_DEPTH - WALL_GAP / 2]}
        scale={[cleatWidth, 0.32, WALL_GAP]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#181c1a" roughness={0.75} metalness={0.35} />
      </mesh>

      {/* Shared board writing surface at z = 0.001 (Green Chalkboard or White Magnetic Board) */}
      <mesh
        position={[centerX, centerY, 0.001]}
        scale={[width, height, 1]}
        receiveShadow
        onClick={handleEmptyBoardClick}
        onDoubleClick={handleDoubleClick}
      >
        <planeGeometry ref={frontGeomRef} args={[1, 1]} />
        <meshStandardMaterial
          key={boardType}
          map={textures.map}
          roughnessMap={textures.roughnessMap}
          bumpMap={textures.bumpMap}
          bumpScale={isWhiteboard ? 0.004 : 0.018}
          roughness={isWhiteboard ? 0.28 : 0.92}
          metalness={isWhiteboard ? 0.05 : 0.02}
        />
      </mesh>

      {/* Optional world-anchored planning grid */}
      {showGrid && (
        <mesh
          position={[centerX, centerY, 0.004]}
          scale={[width, height, 1]}
          material={gridMaterial}
        >
          <planeGeometry args={[1, 1]} />
        </mesh>
      )}
    </group>
  );
}
