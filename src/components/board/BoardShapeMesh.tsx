import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import {
  resolveEffectiveHazePadRatio,
  resolveEffectiveMaterialOverride,
  useDrawingMaterialsStore,
} from '../../store/useDrawingMaterialsStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected, useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { BOARD_FRONT_Z } from '../../types/note';
import {
  type BoardShape,
  type CustomShapeAsset,
  getShapeDefinition,
} from '../../types/shape';
import {
  canInteractWithShapeBody,
  canInteractWithShapeCornerHandle,
} from '../../utils/inputPriority';
import { clearOtherLayerSelections, layerSlot } from '../../utils/layerOrder';
import {
  isCtrlMultiSelectClick,
  selectSingleBoardObject,
  toggleMultiSelectBoardObject,
} from '../../utils/multiSelection';
import { tryStartBoardGroupDrag } from '../../utils/groupDragController';
import { hashStringToSeed } from '../../utils/annotationMaterialConfig';
import {
  acquireAnnotationFillMaterial,
  acquireAnnotationMaterial,
  releaseAnnotationMaterial,
} from '../../utils/annotationMaterialFactory';
import { buildBuiltInShapeGeometries } from '../../utils/shapeGeometry';
import {
  SHAPE_SVG_DEFAULT_RES_PX,
  acquireCachedShapeSvgTexture,
  getShapeSvgTextureKey,
  releaseShapeSvgTexture,
  renderAndAcquireShapeSvgTexture,
  selectCustomSvgResolutionTier,
} from '../../utils/shapeTextures';

const SHARED_UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
const SHARED_ROTATE_KNOB_GEOM = new THREE.CircleGeometry(0.085, 20);
const SHARED_CORNER_GEOM = new THREE.PlaneGeometry(0.14, 0.14);
const BOARD_PLANE = new THREE.Plane(new THREE.Vector3(0, 0, 1), -BOARD_FRONT_Z);

export type ShapeTransformCorner = 'nw' | 'ne' | 'se' | 'sw' | 'rotate';

interface BoardShapeMeshProps {
  shape: BoardShape;
  customAsset?: CustomShapeAsset;
  stackRank: number;
  totalLayerCount?: number;
  isSelected: boolean;
  onStartDrag: (id: string, grabOffsetX: number, grabOffsetY: number) => void;
  onStartTransform: (id: string, handle: ShapeTransformCorner) => void;
}

export function BoardShapeMesh({
  shape,
  customAsset,
  stackRank,
  totalLayerCount = Math.max(1, stackRank + 1),
  isSelected,
  onStartDrag,
  onStartTransform,
}: BoardShapeMeshProps) {
  const { camera, gl, raycaster, size } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const maxTexSize = gl.capabilities.maxTextureSize ?? 2048;

  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const boardType = useBoardStore((s) => s.boardType);
  const isLayerHovered = useLayerHistoryStore(
    (s) => s.hoveredLayerItem?.kind === 'shape' && s.hoveredLayerItem.id === shape.id
  );
  const isMultiSelected = useIsMultiSelected('shape', shape.id);
  const hasSelectionOutline = isSelected || isMultiSelected;

  const hitPoint = useMemo(() => new THREE.Vector3(), []);
  const projVecA = useMemo(() => new THREE.Vector3(), []);
  const projVecB = useMemo(() => new THREE.Vector3(), []);

  const slot = layerSlot(stackRank, 'shape', totalLayerCount);
  const shapeZ = slot.z;
  const baseRenderOrder = slot.baseRenderOrder;

  const chalkPrefs = useDrawingMaterialsStore((s) => s.chalk);
  const markerPrefs = useDrawingMaterialsStore((s) => s.marker);
  const comparisonMode = useDrawingMaterialsStore((s) => s.comparisonMode);
  const matOverride = useMemo(
    () =>
      resolveEffectiveMaterialOverride(
        boardType,
        chalkPrefs,
        markerPrefs,
        comparisonMode,
        'pen'
      ),
    [boardType, chalkPrefs, markerPrefs, comparisonMode]
  );

  const builtInKind = shape.builtInKind ?? 'rectangle';
  const def = shape.shapeType === 'builtin' ? getShapeDefinition(builtInKind) : null;
  const shapeSeed = useMemo(() => hashStringToSeed(shape.id), [shape.id]);
  const hazePadRatio = resolveEffectiveHazePadRatio(
    boardType,
    chalkPrefs,
    comparisonMode,
    'pen'
  );
  const hasOutline = Boolean(shape.strokeColor);

  // Crisp single-coverage vector geometries for built-in shapes (fill masked by outline)
  const builtGeoms = useMemo(() => {
    if (shape.shapeType !== 'builtin') return null;
    return buildBuiltInShapeGeometries(builtInKind, shape.width, shape.height, {
      strokeWidth: shape.strokeWidth,
      strokeDash: shape.strokeDash,
      cornerRadiusRatio: shape.cornerRadiusRatio,
      arrowheadScale: shape.arrowheadScale,
      curveAmount: shape.curveAmount,
      opacity: shape.opacity,
      seed: shapeSeed,
      hasOutline,
      hazePadRatio,
    });
  }, [
    shape.shapeType,
    builtInKind,
    shape.width,
    shape.height,
    shape.strokeWidth,
    shape.strokeDash,
    shape.cornerRadiusRatio,
    shape.arrowheadScale,
    shape.curveAmount,
    shape.opacity,
    shapeSeed,
    hasOutline,
    hazePadRatio,
  ]);

  const fillMeshRef = useRef<THREE.Mesh>(null);
  const strokeMeshRef = useRef<THREE.Mesh>(null);
  const headMeshRef = useRef<THREE.Mesh>(null);
  const fillMatKeyRef = useRef<string | null>(null);
  const strokeMatKeyRef = useRef<string | null>(null);
  const effectiveStrokeColor = shape.strokeColor ?? shape.fillColor ?? '#EADBB8';

  // Acquire new fill material BEFORE releasing old (zero flash on board/color switch)
  useLayoutEffect(() => {
    if (shape.shapeType !== 'builtin' || !shape.fillColor || !def?.supportsFill) {
      if (fillMatKeyRef.current) {
        releaseAnnotationMaterial(fillMatKeyRef.current);
        fillMatKeyRef.current = null;
      }
      return;
    }
    const next = acquireAnnotationFillMaterial(boardType, shape.fillColor, matOverride);
    const prevKey = fillMatKeyRef.current;
    fillMatKeyRef.current = next.key;
    if (fillMeshRef.current) fillMeshRef.current.material = next.material;
    if (prevKey && prevKey !== next.key) {
      releaseAnnotationMaterial(prevKey);
    }
    return () => {
      if (fillMatKeyRef.current === next.key) {
        fillMatKeyRef.current = null;
        releaseAnnotationMaterial(next.key);
      }
    };
  }, [shape.shapeType, shape.fillColor, def?.supportsFill, boardType, matOverride, builtGeoms?.fillGeom]);

  // Acquire new stroke material BEFORE releasing old
  useLayoutEffect(() => {
    if (shape.shapeType !== 'builtin' || (!shape.strokeColor && !builtGeoms?.arrowheadGeom)) {
      if (strokeMatKeyRef.current) {
        releaseAnnotationMaterial(strokeMatKeyRef.current);
        strokeMatKeyRef.current = null;
      }
      return;
    }
    const next = acquireAnnotationMaterial(
      boardType,
      'pen',
      effectiveStrokeColor,
      matOverride
    );
    const prevKey = strokeMatKeyRef.current;
    strokeMatKeyRef.current = next.key;
    if (strokeMeshRef.current) strokeMeshRef.current.material = next.material;
    if (headMeshRef.current) headMeshRef.current.material = next.material;
    if (prevKey && prevKey !== next.key) {
      releaseAnnotationMaterial(prevKey);
    }
    return () => {
      if (strokeMatKeyRef.current === next.key) {
        strokeMatKeyRef.current = null;
        releaseAnnotationMaterial(next.key);
      }
    };
  }, [shape.shapeType, shape.strokeColor, effectiveStrokeColor, boardType, matOverride, builtGeoms?.strokeGeom, builtGeoms?.arrowheadGeom]);

  useEffect(() => {
    return () => {
      if (!builtGeoms) return;
      builtGeoms.fillGeom?.dispose();
      builtGeoms.strokeGeom?.dispose();
      builtGeoms.arrowheadGeom?.dispose();
      builtGeoms.outlineLoopGeom.dispose();
    };
  }, [builtGeoms]);

  // Bounding outline & rotate stem for custom SVG shapes
  const customOutlineGeom = useMemo(() => {
    if (shape.shapeType !== 'custom') return null;
    const hw = Math.max(0.05, shape.width / 2);
    const hh = Math.max(0.05, shape.height / 2);
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-hw, hh, 0),
      new THREE.Vector3(hw, hh, 0),
      new THREE.Vector3(hw, hh, 0),
      new THREE.Vector3(hw, -hh, 0),
      new THREE.Vector3(hw, -hh, 0),
      new THREE.Vector3(-hw, -hh, 0),
      new THREE.Vector3(-hw, -hh, 0),
      new THREE.Vector3(-hw, hh, 0),
    ]);
  }, [shape.shapeType, shape.width, shape.height]);

  useEffect(() => {
    return () => {
      customOutlineGeom?.dispose();
    };
  }, [customOutlineGeom]);

  const rotateStemGeom = useMemo(() => {
    const hh = Math.max(0.05, shape.height / 2);
    return new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, hh, 0),
      new THREE.Vector3(0, hh + 0.4, 0),
    ]);
  }, [shape.height]);

  useEffect(() => {
    return () => {
      rotateStemGeom.dispose();
    };
  }, [rotateStemGeom]);

  // Custom SVG camera-aware high-res texture rendering
  const [svgTex, setSvgTex] = useState<THREE.CanvasTexture | null>(null);
  const [targetResPx, setTargetResPx] = useState<number>(SHAPE_SVG_DEFAULT_RES_PX);
  const desiredResRef = useRef(targetResPx);
  const resTimerRef = useRef<number | null>(null);
  const activeTexKeyRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (resTimerRef.current !== null) {
        window.clearTimeout(resTimerRef.current);
      }
      if (activeTexKeyRef.current) {
        releaseShapeSvgTexture(activeTexKeyRef.current);
        activeTexKeyRef.current = null;
      }
    };
  }, []);

  useFrame(() => {
    if (shape.shapeType !== 'custom' || !customAsset) return;
    projVecA.set(shape.x - shape.width / 2, shape.y, shapeZ).project(camera);
    projVecB.set(shape.x + shape.width / 2, shape.y, shapeZ).project(camera);
    const dpr = gl.getPixelRatio();
    const screenW = Math.abs(projVecB.x - projVecA.x) * 0.5 * size.width * dpr;
    const screenH =
      (screenW / Math.max(0.2, shape.width)) * Math.max(0.2, shape.height);
    const longPx = Math.max(screenW, screenH);
    const tier = selectCustomSvgResolutionTier(longPx, isSelected, maxTexSize);
    if (tier !== desiredResRef.current) {
      desiredResRef.current = tier;
      if (resTimerRef.current !== null) window.clearTimeout(resTimerRef.current);
      resTimerRef.current = window.setTimeout(() => {
        resTimerRef.current = null;
        setTargetResPx(desiredResRef.current);
      }, 150);
    }
  });

  const strokeWidthRatio =
    customAsset && shape.width > 0
      ? (shape.strokeWidth / shape.width) * customAsset.viewBoxWidth
      : 2;

  useEffect(() => {
    if (shape.shapeType !== 'custom' || !customAsset) {
      setSvgTex(null);
      return;
    }

    const desiredKey = getShapeSvgTextureKey(
      customAsset.id,
      shape.fillColor,
      shape.backgroundColor,
      shape.strokeColor,
      strokeWidthRatio,
      targetResPx
    );
    const cached = acquireCachedShapeSvgTexture(desiredKey);
    if (cached) {
      const old = activeTexKeyRef.current;
      activeTexKeyRef.current = desiredKey;
      setSvgTex(cached);
      if (old && old !== desiredKey) releaseShapeSvgTexture(old);
      return;
    }

    const ac = new AbortController();
    void renderAndAcquireShapeSvgTexture({
      assetId: customAsset.id,
      svgMarkup: customAsset.svgMarkup,
      aspect: customAsset.aspect,
      fillColor: shape.fillColor,
      backgroundColor: shape.backgroundColor,
      strokeColor: shape.strokeColor,
      strokeWidthRatio,
      targetLongSidePx: targetResPx,
      maxAniso,
      signal: ac.signal,
    }).then((res) => {
      if (!res || ac.signal.aborted) {
        if (res) releaseShapeSvgTexture(res.key);
        return;
      }
      const old = activeTexKeyRef.current;
      activeTexKeyRef.current = res.key;
      setSvgTex(res.texture);
      if (old && old !== res.key) {
        releaseShapeSvgTexture(old);
      }
    });

    return () => {
      ac.abort();
    };
  }, [
    shape.shapeType,
    customAsset,
    shape.fillColor,
    shape.backgroundColor,
    shape.strokeColor,
    strokeWidthRatio,
    targetResPx,
    maxAniso,
  ]);

  const handleBodyPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithShapeBody({
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
        resizingPhotoId: usePhotosStore.getState().resizingPhotoId,
        resizingDocumentId: useDocumentsStore.getState().resizingDocumentId,
        transformingShapeId: useShapesStore.getState().transformingShapeId,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }

    e.stopPropagation();
    if (isCtrlMultiSelectClick(e)) {
      toggleMultiSelectBoardObject('shape', shape.id);
      return;
    }
    if (raycaster.ray.intersectPlane(BOARD_PLANE, hitPoint)) {
      if (
        tryStartBoardGroupDrag({
          kind: 'shape',
          id: shape.id,
          worldX: hitPoint.x,
          worldY: hitPoint.y,
          domElement: gl.domElement,
          camera,
          pointerId: e.pointerId,
        })
      ) {
        return;
      }
    }
    useMultiSelectionStore.getState().clearMultiSelection();
    let offsetX = 0;
    let offsetY = 0;
    if (raycaster.ray.intersectPlane(BOARD_PLANE, hitPoint)) {
      offsetX = shape.x - hitPoint.x;
      offsetY = shape.y - hitPoint.y;
    }
    onStartDrag(shape.id, offsetX, offsetY);
  };

  const handleCornerDown = (
    e: ThreeEvent<PointerEvent>,
    corner: ShapeTransformCorner
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithShapeCornerHandle({
        isSelected,
        isLocked: shape.locked,
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }
    e.stopPropagation();
    clearOtherLayerSelections('shape');
    useRopesStore.getState().selectRope(null);
    onStartTransform(shape.id, corner);
  };

  const outlineGeom = builtGeoms?.outlineLoopGeom ?? customOutlineGeom;
  const hitW = Math.max(shape.width, 0.55);
  const hitH = Math.max(shape.height, 0.55);
  const hw = shape.width / 2;
  const hh = shape.height / 2;

  return (
    <group
      name={`board-shape-${shape.id}`}
      position={[shape.x, shape.y, shapeZ]}
      rotation={[0, 0, shape.rotation]}
    >
      {/* Generous invisible hit plane so thin lines, arrows, brackets, and hollow shapes select reliably */}
      <mesh
        geometry={SHARED_UNIT_PLANE}
        scale={[hitW, hitH, 1]}
        renderOrder={baseRenderOrder + 1}
        onPointerDown={handleBodyPointerDown}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (e.ctrlKey || e.metaKey) return;
          if (useViewerStore.getState().activeViewer !== null) return;
          if (useRopesStore.getState().ropeMode) return;
          selectSingleBoardObject('shape', shape.id);
        }}
      >
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {/* Built-in single-coverage material-aware 3D vector geometry */}
      {shape.shapeType === 'builtin' && builtGeoms && (
        <>
          {builtGeoms.fillGeom && shape.fillColor && def?.supportsFill && (
            <mesh
              ref={fillMeshRef}
              geometry={builtGeoms.fillGeom}
              renderOrder={baseRenderOrder + 1}
              raycast={() => {}}
            />
          )}

          {builtGeoms.strokeGeom && shape.strokeColor && (
            <mesh
              ref={strokeMeshRef}
              geometry={builtGeoms.strokeGeom}
              position={[0, 0, 0.001]}
              renderOrder={baseRenderOrder + 2}
              raycast={() => {}}
            />
          )}

          {builtGeoms.arrowheadGeom && (shape.strokeColor || shape.fillColor) && (
            <mesh
              ref={headMeshRef}
              geometry={builtGeoms.arrowheadGeom}
              position={[0, 0, 0.001]}
              renderOrder={baseRenderOrder + 2}
              raycast={() => {}}
            />
          )}
        </>
      )}

      {/* Custom sanitized SVG high-res CanvasTexture */}
      {shape.shapeType === 'custom' && (
        <mesh
          geometry={SHARED_UNIT_PLANE}
          scale={[shape.width, shape.height, 1]}
          position={[0, 0, 0.001]}
          renderOrder={baseRenderOrder + 2}
          raycast={() => {}}
        >
          {svgTex ? (
            <meshBasicMaterial
              map={svgTex}
              transparent
              alphaTest={0.01}
              opacity={shape.opacity}
              depthWrite={false}
              toneMapped={false}
              polygonOffset
              polygonOffsetFactor={-1}
            />
          ) : (
            <meshBasicMaterial
              color="#D8C49A"
              transparent
              opacity={0.35}
              depthWrite={false}
            />
          )}
        </mesh>
      )}

      {/* Selected, multi-selected, or Layers-hovered outline */}
      {(hasSelectionOutline || isLayerHovered) && !isViewerOpen && outlineGeom && (
        <lineSegments
          geometry={outlineGeom}
          position={[0, 0, 0.003]}
          renderOrder={baseRenderOrder + 4}
          raycast={() => {}}
        >
          <lineBasicMaterial
            color={
              hasSelectionOutline
                ? shape.locked
                  ? '#8E2F25'
                  : '#C9A46A'
                : '#EAD9B0'
            }
            transparent={!hasSelectionOutline}
            opacity={hasSelectionOutline ? 1 : 0.85}
          />
        </lineSegments>
      )}

      {/* Interactive 4 corner scale handles + top rotation knob when selected & unlocked */}
      {isSelected && !shape.locked && !isViewerOpen && (
        <>
          {(
            [
              { id: 'nw' as const, x: -hw, y: hh, cursor: 'nwse-resize' },
              { id: 'ne' as const, x: hw, y: hh, cursor: 'nesw-resize' },
              { id: 'se' as const, x: hw, y: -hh, cursor: 'nwse-resize' },
              { id: 'sw' as const, x: -hw, y: -hh, cursor: 'nesw-resize' },
            ] as const
          ).map((c) => (
            <group key={c.id} position={[c.x, c.y, 0.006]}>
              <mesh
                geometry={SHARED_CORNER_GEOM}
                renderOrder={baseRenderOrder + 5}
                raycast={() => {}}
              >
                <meshBasicMaterial color="#EADBB8" depthWrite={false} toneMapped={false} />
              </mesh>
              <mesh
                geometry={SHARED_CORNER_GEOM}
                scale={[2.2, 2.2, 1]}
                renderOrder={baseRenderOrder + 7}
                onPointerDown={(e) => handleCornerDown(e, c.id)}
                onPointerEnter={() => {
                  document.body.style.cursor = c.cursor;
                }}
                onPointerLeave={() => {
                  if (!useShapesStore.getState().transformingShapeId) {
                    document.body.style.cursor = '';
                  }
                }}
              >
                <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
              </mesh>
            </group>
          ))}

          {/* Top rotation stem + knob */}
          <lineSegments
            geometry={rotateStemGeom}
            position={[0, 0, 0.004]}
            renderOrder={baseRenderOrder + 4}
            raycast={() => {}}
          >
            <lineBasicMaterial color="#C9A46A" />
          </lineSegments>
          <group position={[0, hh + 0.4, 0.006]}>
            <mesh
              geometry={SHARED_ROTATE_KNOB_GEOM}
              renderOrder={baseRenderOrder + 5}
              raycast={() => {}}
            >
              <meshBasicMaterial color="#EADBB8" depthWrite={false} toneMapped={false} />
            </mesh>
            <mesh
              geometry={SHARED_ROTATE_KNOB_GEOM}
              scale={[2.2, 2.2, 1]}
              renderOrder={baseRenderOrder + 7}
              onPointerDown={(e) => handleCornerDown(e, 'rotate')}
              onPointerEnter={() => {
                document.body.style.cursor = 'grab';
              }}
              onPointerLeave={() => {
                if (!useShapesStore.getState().transformingShapeId) {
                  document.body.style.cursor = '';
                }
              }}
            >
              <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
            </mesh>
          </group>
        </>
      )}
    </group>
  );
}
