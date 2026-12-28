import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Copy, Eye, MessageSquare, Trash2, ZoomIn } from 'lucide-react';
import { LayerOrderButtons } from '../ui/LayerOrderButtons';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected } from '../../store/useMultiSelectionStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useViewerStore } from '../../store/useViewerStore';
import {
  FLOATING_TOOLBAR_Z_INDEX_RANGE,
  useIsAnyDialogOpen,
} from '../../utils/floatingToolbar';
import {
  isCtrlMultiSelectClick,
  toggleMultiSelectBoardObject,
} from '../../utils/multiSelection';
import { tryStartBoardGroupDrag } from '../../utils/groupDragController';
import { projectItemScreenRect } from '../../utils/viewerMath';
import { BOARD_FRONT_Z } from '../../types/note';
import { type PinnedPhoto as PinnedPhotoType, getPhotoDimensions } from '../../types/photo';
import { defaultImageStorage } from '../../utils/imageStorage';
import {
  canInteractWithPhotoBody,
  canInteractWithPhotoCornerHandle,
} from '../../utils/inputPriority';
import { layerSlot } from '../../utils/layerOrder';
import { getNoteShadowTexture, getPinHeadGeometry, getPinShaftGeometry } from '../../utils/noteTextures';
import { ensureNoteFontLoaded } from '../../utils/noteTextures';
import {
  PHOTO_HIGH_RES_LONG_SIDE,
  PHOTO_LOW_RES_LONG_SIDE,
  PHOTO_TEXTURE_MEMORY_BUDGET_BYTES,
  type PhotoLoadStatus,
  type PhotoRenderDescriptor,
  acquirePhotoTexture,
  getPhotoCornerHandleGeometry,
  getPhotoGeometry,
  getPhotoOutlineGeometry,
  getPhotoShadowGeometry,
  getPhotoTextureCacheMemoryBytes,
  redrawCachedPhotoCaption,
  releasePhotoTexture,
} from '../../utils/photoTextures';

interface PinnedPhotoProps {
  photo: PinnedPhotoType;
  stackRank: number;
  totalLayerCount?: number;
  isSelected: boolean;
  isEditingCaption: boolean;
  onStartDrag: (photoId: string, grabOffsetX: number, grabOffsetY: number) => void;
  onStartResize: (photoId: string) => void;
  onEditCaption: (photoId: string) => void;
  onDuplicate: (photoId: string) => void;
  onRequestDelete: (photoId: string) => void;
}

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

const CORNERS: Array<{ id: 'nw' | 'ne' | 'se' | 'sw'; sx: number; sy: number; cursor: string }> = [
  { id: 'nw', sx: -1, sy: 1, cursor: 'nwse-resize' },
  { id: 'se', sx: 1, sy: -1, cursor: 'nwse-resize' },
  { id: 'ne', sx: 1, sy: 1, cursor: 'nesw-resize' },
  { id: 'sw', sx: -1, sy: -1, cursor: 'nesw-resize' },
];

export function PinnedPhoto({
  photo,
  stackRank,
  totalLayerCount = Math.max(1, stackRank + 1),
  isSelected,
  isEditingCaption,
  onStartDrag,
  onStartResize,
  onEditCaption,
  onDuplicate,
  onRequestDelete,
}: PinnedPhotoProps) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const raycaster = useThree((s) => s.raycaster);
  const size = useThree((s) => s.size);
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const zoomToNote = useCameraStore((s) => s.zoomToNote);
  const markImageMissing = usePhotosStore((s) => s.markImageMissing);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const isAnyDialogOpen = useIsAnyDialogOpen();
  const isLayerHovered = useLayerHistoryStore(
    (s) => s.hoveredLayerItem?.kind === 'photo' && s.hoveredLayerItem.id === photo.id
  );
  const isMultiSelected = useIsMultiSelected('photo', photo.id);
  const hasSelectionOutline = isSelected || isMultiSelected;

  const dims = getPhotoDimensions(photo.width, photo.aspect);
  const unitDims = getPhotoDimensions(1, photo.aspect);

  // Load image Blob lazily from IndexedDB without holding extra 1600px bitmaps
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loadStatus, setLoadStatus] = useState<PhotoLoadStatus>('loading');

  useEffect(() => {
    let active = true;
    setLoadStatus('loading');
    defaultImageStorage
      .load(photo.imageId)
      .then((loaded) => {
        if (!active) return;
        if (loaded) {
          setBlob(loaded);
          setLoadStatus('ready');
          markImageMissing(photo.imageId, false);
        } else {
          setBlob(null);
          setLoadStatus('missing');
          markImageMissing(photo.imageId, true);
        }
      })
      .catch(() => {
        if (!active) return;
        setBlob(null);
        setLoadStatus('missing');
        markImageMissing(photo.imageId, true);
      });
    return () => {
      active = false;
    };
  }, [photo.imageId, markImageMissing]);

  // Dynamic resolution LOD (512px distant vs 1024px close/selected) + frustum visibility culling
  const [longSidePx, setLongSidePx] = useState<number>(() =>
    isSelected ? PHOTO_HIGH_RES_LONG_SIDE : PHOTO_LOW_RES_LONG_SIDE
  );
  const [isInView, setIsInView] = useState(true);
  const [hitScale, setHitScale] = useState(1);

  const resRef = useRef(longSidePx);
  const visRef = useRef(true);
  const hitScaleRef = useRef(1);
  const frustumHelper = useMemo(() => new THREE.Frustum(), []);
  const projMatrixHelper = useMemo(() => new THREE.Matrix4(), []);
  const boundsSphereHelper = useMemo(() => new THREE.Sphere(), []);

  useFrame(({ camera }) => {
    boundsSphereHelper.center.set(photo.x, photo.y, BOARD_FRONT_Z);
    boundsSphereHelper.radius = Math.max(dims.width, dims.height) * 0.85;

    projMatrixHelper.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustumHelper.setFromProjectionMatrix(projMatrixHelper);

    const visibleNow = isSelected || isEditingCaption || frustumHelper.intersectsSphere(boundsSphereHelper);
    if (visibleNow !== visRef.current) {
      visRef.current = visibleNow;
      setIsInView(visibleNow);
    }
    if (!visibleNow) return;

    const camDist = camera.position.distanceTo(boundsSphereHelper.center);
    const vFov = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov ?? 44);
    const worldPerPx = (camDist * 2 * Math.tan(vFov / 2)) / Math.max(1, size.height);
    const estScreenPx = dims.width / Math.max(1e-4, worldPerPx);

    // Maintain at least 24px touch/mouse hit radius on corner handles at any camera zoom
    const minWorldRadiusFor24Px = 14 * worldPerPx;
    const desiredHitScale = Math.max(1, Math.min(3.5, minWorldRadiusFor24Px / 0.11));
    if (Math.abs(desiredHitScale - hitScaleRef.current) > 0.25) {
      hitScaleRef.current = desiredHitScale;
      setHitScale(desiredHitScale);
    }

    let desiredRes = resRef.current;
    if (isSelected) {
      desiredRes = PHOTO_HIGH_RES_LONG_SIDE;
    } else if (
      resRef.current === PHOTO_LOW_RES_LONG_SIDE &&
      estScreenPx >= 190 &&
      getPhotoTextureCacheMemoryBytes() < PHOTO_TEXTURE_MEMORY_BUDGET_BYTES
    ) {
      desiredRes = PHOTO_HIGH_RES_LONG_SIDE;
    } else if (
      resRef.current === PHOTO_HIGH_RES_LONG_SIDE &&
      (estScreenPx <= 150 ||
        (getPhotoTextureCacheMemoryBytes() > PHOTO_TEXTURE_MEMORY_BUDGET_BYTES &&
          estScreenPx < 240))
    ) {
      desiredRes = PHOTO_LOW_RES_LONG_SIDE;
    }

    if (desiredRes !== resRef.current) {
      resRef.current = desiredRes;
      setLongSidePx(desiredRes);
    }
  });

  const photoGeom = useMemo(() => getPhotoGeometry(photo.aspect), [photo.aspect]);
  const shadowGeom = useMemo(() => getPhotoShadowGeometry(photo.aspect), [photo.aspect]);
  const outlineGeom = useMemo(() => getPhotoOutlineGeometry(photo.aspect), [photo.aspect]);
  const cornerGeom = useMemo(() => getPhotoCornerHandleGeometry(), []);
  const shadowTex = useMemo(() => getNoteShadowTexture(), []);
  const pinShaftGeom = useMemo(() => getPinShaftGeometry(), []);
  const pinHeadGeom = useMemo(() => getPinHeadGeometry(), []);

  const descriptor: PhotoRenderDescriptor = useMemo(
    () => ({
      imageId: photo.imageId,
      caption: photo.caption,
      aspect: photo.aspect,
      width: photo.width,
      longSidePx,
      status: loadStatus,
    }),
    [photo.imageId, photo.caption, photo.aspect, photo.width, longSidePx, loadStatus]
  );

  const texture = useMemo(
    () => (isInView ? acquirePhotoTexture(descriptor, blob, maxAniso) : null),
    [isInView, descriptor, blob, maxAniso]
  );

  useEffect(() => {
    if (!isInView) return;
    const released = descriptor;
    return () => {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => releasePhotoTexture(released));
      } else {
        releasePhotoTexture(released);
      }
    };
  }, [isInView, descriptor]);

  useEffect(() => {
    let active = true;
    if (photo.caption.trim().length === 0) return;
    ensureNoteFontLoaded('caveat', true, false).then(() => {
      if (active && isInView && blob) {
        redrawCachedPhotoCaption(descriptor, blob);
      }
    });
    return () => {
      active = false;
    };
  }, [descriptor, blob, isInView, photo.caption]);

  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const hitPoint = useMemo(() => new THREE.Vector3(), []);

  const slot = layerSlot(stackRank, 'photo', totalLayerCount);
  const photoZ = slot.z;
  const baseRenderOrder = slot.baseRenderOrder;

  const handleBodyPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    const boardDragging = useBoardStore.getState().draggingHandle;
    const photoResizing = usePhotosStore.getState().resizingPhotoId;
    if (
      !canInteractWithPhotoBody({
        draggingBoardHandle: boardDragging,
        resizingPhotoId: photoResizing,
        resizingDocumentId: useDocumentsStore.getState().resizingDocumentId,
        transformingShapeId: useShapesStore.getState().transformingShapeId,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }

    e.stopPropagation();
    if (!isEditingCaption && isCtrlMultiSelectClick(e)) {
      toggleMultiSelectBoardObject('photo', photo.id);
      return;
    }
    downPosRef.current = { x: e.clientX, y: e.clientY };

    let offsetX = 0;
    let offsetY = 0;
    if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, hitPoint)) {
      offsetX = photo.x - hitPoint.x;
      offsetY = photo.y - hitPoint.y;

      if (
        !isEditingCaption &&
        tryStartBoardGroupDrag({
          kind: 'photo',
          id: photo.id,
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

    onStartDrag(photo.id, offsetX, offsetY);
  };

  const openPhotoViewer = () => {
    if (
      isEditingCaption ||
      useViewerStore.getState().activeViewer !== null ||
      useRopesStore.getState().ropeMode ||
      useBoardStore.getState().draggingHandle !== null ||
      usePhotosStore.getState().draggingPhotoId !== null ||
      usePhotosStore.getState().resizingPhotoId !== null
    ) {
      return;
    }
    const project = useCameraStore.getState().projectWorldToScreen;
    const originRect = projectItemScreenRect(
      photo.x,
      photo.y,
      dims.width,
      dims.height,
      project
    );
    usePhotosStore.getState().selectPhoto(photo.id);
    useViewerStore.getState().openViewer('photo', photo.id, originRect);
  };

  const handleBodyPointerUp = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const down = downPosRef.current;
    downPosRef.current = null;
    if (!down) return;

    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > 8) return;

    const now = performance.now();
    const prev = lastTapRef.current;
    if (
      prev &&
      now - prev.time < 320 &&
      Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 22
    ) {
      lastTapRef.current = null;
      openPhotoViewer();
    } else {
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
    }
  };

  const handleDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) return;
    openPhotoViewer();
  };

  const handleCornerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithPhotoCornerHandle({
        isSelected,
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
      })
    ) {
      return;
    }
    e.stopPropagation();
    onStartResize(photo.id);
  };

  return (
    <group
      position={[photo.x, photo.y, photoZ]}
      rotation={[0, 0, photo.rotation]}
      name={`pinned-photo-${photo.id}`}
    >
      {/* Contact shadow scaled cleanly to polaroid width */}
      <mesh
        position={[0.04, -0.05, -0.006]}
        scale={[photo.width, photo.width, 1]}
        geometry={shadowGeom}
        renderOrder={baseRenderOrder}
      >
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.75}
          depthWrite={false}
        />
      </mesh>

      {/* Main Polaroid paper sheet */}
      <mesh
        visible={isInView}
        scale={[photo.width, photo.width, 1]}
        geometry={photoGeom}
        castShadow
        receiveShadow
        renderOrder={baseRenderOrder + 2}
        onPointerDown={handleBodyPointerDown}
        onPointerUp={handleBodyPointerUp}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleDoubleClick}
      >
        <meshStandardMaterial
          map={texture}
          color={texture ? '#ffffff' : '#D5D2CA'}
          roughness={0.72}
          metalness={0.02}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Top center push-pin holding the photo */}
      <group position={[0, dims.height / 2 - 0.14, 0.015]}>
        <mesh geometry={pinShaftGeom} position={[0, 0, 0.025]} castShadow>
          <meshStandardMaterial color="#9BA3A8" roughness={0.28} metalness={0.88} />
        </mesh>
        <mesh geometry={pinHeadGeom} position={[0, 0, 0.068]} castShadow>
          <meshStandardMaterial color="#2B2118" roughness={0.35} metalness={0.18} />
        </mesh>
      </group>

      {/* Selected / multi-selected / hovered brass outline + 4 proportional corner scale handles + floating controls */}
      {(hasSelectionOutline || isLayerHovered) && !isViewerOpen && (
        <lineSegments
          scale={[photo.width, photo.width, 1]}
          geometry={outlineGeom}
          position={[0, 0, 0.012]}
          renderOrder={baseRenderOrder + 4}
          raycast={() => {}}
        >
          <lineBasicMaterial
            color={hasSelectionOutline ? '#C9A46A' : '#EAD9B0'}
            transparent={!hasSelectionOutline}
            opacity={hasSelectionOutline ? 1 : 0.85}
          />
        </lineSegments>
      )}
      {isSelected && !isViewerOpen && (
        <>

          {!isEditingCaption &&
            CORNERS.map((c) => {
              const cornerX = c.sx * (dims.width / 2);
              const cornerY = c.sy * ((photo.width * unitDims.height) / 2);
              return (
                <group key={c.id} position={[cornerX, cornerY, 0.02]}>
                  {/* Visible circular brass corner handle */}
                  <mesh
                    geometry={cornerGeom}
                    scale={[0.72, 0.72, 1]}
                    renderOrder={baseRenderOrder + 5}
                  >
                    <meshStandardMaterial
                      color="#C9A46A"
                      roughness={0.35}
                      metalness={0.45}
                    />
                  </mesh>
                  {/* Generous >= 24px touch/mouse invisible hit circle */}
                  <mesh
                    geometry={cornerGeom}
                    scale={[hitScale, hitScale, 1]}
                    renderOrder={baseRenderOrder + 7}
                    onPointerDown={handleCornerDown}
                    onPointerEnter={() => {
                      document.body.style.cursor = c.cursor;
                    }}
                    onPointerLeave={() => {
                      if (!usePhotosStore.getState().resizingPhotoId) {
                        document.body.style.cursor = '';
                      }
                    }}
                  >
                    <meshBasicMaterial transparent opacity={0} depthWrite={false} />
                  </mesh>
                </group>
              );
            })}

          {!isEditingCaption && !isAnyDialogOpen && (
            <Html
              position={[dims.width / 2 - 0.06, dims.height / 2 + 0.18, 0.08]}
              center
              zIndexRange={FLOATING_TOOLBAR_Z_INDEX_RANGE}
              style={{ pointerEvents: 'auto' }}
            >
              <div
                data-beboard-item-toolbar="true"
                onPointerDown={(e) => e.stopPropagation()}
                className="flex w-max max-w-[calc(100vw-16px)] flex-wrap items-center justify-center gap-1 rounded-[3px] border border-[var(--hud-ink)] bg-[var(--hud-paper)] px-1.5 py-1 shadow-[0_3px_10px_rgba(0,0,0,0.45)]"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openPhotoViewer();
                  }}
                  title="View photo (Enter)"
                  aria-label="View photo (Enter)"
                  className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
                >
                  <Eye className="h-3 w-3" />
                  <span>View</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditCaption(photo.id);
                  }}
                  title="Edit photo caption"
                  aria-label="Edit photo caption"
                  className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
                >
                  <MessageSquare className="h-3 w-3" />
                  <span>Caption</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    zoomToNote(
                      photo.x,
                      photo.y,
                      dims.width,
                      dims.height,
                      photo.rotation
                    );
                  }}
                  title="Zoom to photo (Z)"
                  aria-label="Zoom to photo (Z)"
                  className="flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
                >
                  <ZoomIn className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDuplicate(photo.id);
                  }}
                  title="Duplicate photo"
                  aria-label="Duplicate photo"
                  className="flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
                >
                  <Copy className="h-3 w-3" />
                </button>
                <LayerOrderButtons kind="photo" id={photo.id} />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequestDelete(photo.id);
                  }}
                  title="Delete photo (Delete)"
                  aria-label="Delete photo"
                  className="flex items-center justify-center rounded-[2px] border border-[var(--hud-red)]/60 bg-[var(--hud-key-bg)] p-1 text-[var(--hud-red)] hover:bg-[var(--hud-key-hover)]"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </Html>
          )}
        </>
      )}
    </group>
  );
}
