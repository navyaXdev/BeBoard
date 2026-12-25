import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { BOARD_FRONT_Z } from '../../types/note';
import { clearOtherLayerSelections, makeLayerKey } from '../../utils/layerOrder';
import { useBoardLayerRanks } from '../../utils/useLayerRanks';
import { compareBoardItemsByZ } from '../../utils/zOrder';
import { BoardShapeMesh, type ShapeTransformCorner } from './BoardShapeMesh';

const MemoBoardShapeMesh = memo(BoardShapeMesh);

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

export function ShapesLayer() {
  const shapes = useShapesStore((s) => s.shapes);
  const customShapes = useShapesStore((s) => s.customShapes);
  const selectedShapeId = useShapesStore((s) => s.selectedShapeId);
  const draggingShapeId = useShapesStore((s) => s.draggingShapeId);
  const transformingShapeId = useShapesStore((s) => s.transformingShapeId);

  const startShapeDrag = useShapesStore((s) => s.startShapeDrag);
  const moveShapeTo = useShapesStore((s) => s.moveShapeTo);
  const endShapeDrag = useShapesStore((s) => s.endShapeDrag);
  const startShapeTransform = useShapesStore((s) => s.startShapeTransform);
  const resizeShapeTo = useShapesStore((s) => s.resizeShapeTo);
  const rotateShapeTo = useShapesStore((s) => s.rotateShapeTo);
  const endShapeTransform = useShapesStore((s) => s.endShapeTransform);

  const { camera, gl } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const ndc = useMemo(() => new THREE.Vector2(), []);
  const intersectPoint = useMemo(() => new THREE.Vector3(), []);
  const grabOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const activeHandleRef = useRef<ShapeTransformCorner | null>(null);

  const customAssetById = useMemo(
    () => new Map(customShapes.map((a) => [a.id, a])),
    [customShapes]
  );

  const orderedShapes = useMemo(
    () => [...shapes].sort(compareBoardItemsByZ),
    [shapes]
  );

  const { ranksByKey, totalCount } = useBoardLayerRanks();

  // Window pointer tracking while moving a shape
  useEffect(() => {
    if (!draggingShapeId) return;
    document.body.style.cursor = 'grabbing';

    const onMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        moveShapeTo(
          draggingShapeId,
          intersectPoint.x + grabOffsetRef.current.x,
          intersectPoint.y + grabOffsetRef.current.y,
          useBoardStore.getState().bounds
        );
      }
    };

    const onUp = () => {
      document.body.style.cursor = '';
      endShapeDrag();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [
    draggingShapeId,
    gl,
    camera,
    raycaster,
    ndc,
    intersectPoint,
    moveShapeTo,
    endShapeDrag,
  ]);

  // Window pointer tracking while resizing corners or rotating
  useEffect(() => {
    if (!transformingShapeId) return;

    const onMove = (e: PointerEvent) => {
      const target = useShapesStore
        .getState()
        .shapes.find((sh) => sh.id === transformingShapeId);
      if (!target) return;

      const rect = gl.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      if (!raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectPoint)) {
        return;
      }

      const handle = activeHandleRef.current;
      if (handle === 'rotate') {
        document.body.style.cursor = 'grabbing';
        const dx = intersectPoint.x - target.x;
        const dy = intersectPoint.y - target.y;
        let angle = Math.atan2(dy, dx) - Math.PI / 2;
        if (e.shiftKey) {
          const snap = Math.PI / 12; // 15-degree increments with Shift
          angle = Math.round(angle / snap) * snap;
        }
        rotateShapeTo(transformingShapeId, angle);
        return;
      }

      // Corner scaling in shape-local rotated space
      const dx = intersectPoint.x - target.x;
      const dy = intersectPoint.y - target.y;
      const cos = Math.cos(target.rotation);
      const sin = Math.sin(target.rotation);
      const localX = dx * cos + dy * sin;
      const localY = -dx * sin + dy * cos;

      const desiredW = Math.abs(localX) * 2;
      const desiredH = Math.abs(localY) * 2;
      const currentBounds = useBoardStore.getState().bounds;
      if (e.shiftKey && !target.lockAspect && target.height > 0) {
        const aspect = target.width / target.height;
        const lockedH = desiredW / aspect;
        resizeShapeTo(transformingShapeId, desiredW, lockedH, currentBounds);
      } else {
        resizeShapeTo(transformingShapeId, desiredW, desiredH, currentBounds);
      }
    };

    const onUp = () => {
      document.body.style.cursor = '';
      activeHandleRef.current = null;
      endShapeTransform();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [
    transformingShapeId,
    gl,
    camera,
    raycaster,
    ndc,
    intersectPoint,
    resizeShapeTo,
    rotateShapeTo,
    endShapeTransform,
  ]);

  const handleStartDrag = useCallback(
    (id: string, grabOffsetX: number, grabOffsetY: number) => {
      grabOffsetRef.current = { x: grabOffsetX, y: grabOffsetY };
      clearOtherLayerSelections('shape');
      useRopesStore.getState().selectRope(null);
      startShapeDrag(id);
    },
    [startShapeDrag]
  );

  const handleStartTransform = useCallback(
    (id: string, handle: ShapeTransformCorner) => {
      activeHandleRef.current = handle;
      clearOtherLayerSelections('shape');
      useRopesStore.getState().selectRope(null);
      startShapeTransform(id);
    },
    [startShapeTransform]
  );

  if (orderedShapes.length === 0) return null;

  return (
    <group name="board-shapes-layer">
      {orderedShapes.map((shape) => (
        <MemoBoardShapeMesh
          key={shape.id}
          shape={shape}
          customAsset={
            shape.shapeType === 'custom' && shape.customShapeId
              ? customAssetById.get(shape.customShapeId)
              : undefined
          }
          stackRank={ranksByKey.get(makeLayerKey('shape', shape.id)) ?? 0}
          totalLayerCount={totalCount}
          isSelected={selectedShapeId === shape.id}
          onStartDrag={handleStartDrag}
          onStartTransform={handleStartTransform}
        />
      ))}
    </group>
  );
}
