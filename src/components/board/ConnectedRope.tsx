import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useIsMultiSelected, useMultiSelectionStore } from '../../store/useMultiSelectionStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { getPhotoDimensions } from '../../types/photo';
import { getDocumentStackDimensions } from '../../utils/documentBounds';
import { ROPE_COLORS, ROPE_THICKNESS_RADIUS, type Rope } from '../../types/rope';
import { canSelectRopeHitTube } from '../../utils/inputPriority';
import {
  isCtrlMultiSelectClick,
  selectSingleBoardObject,
  toggleMultiSelectBoardObject,
} from '../../utils/multiSelection';
import { useGroupsStore } from '../../store/useGroupsStore';
import {
  ROPE_BASE_RENDER_ORDER,
  ROPE_SHADOW_RENDER_ORDER,
  ROPE_SLOTS_PER_ROPE,
  clearOtherLayerSelections,
} from '../../utils/layerOrder';
import type { ConnectableAnchor, ConnectableBoundsItem } from '../../utils/connectables';
import {
  ROPE_HIT_RADIUS_MOUSE,
  ROPE_HIT_RADIUS_TOUCH,
  acquireRopeLabelTexture,
  computeMaxCrossedSurfaceZ,
  computeRopeMidTargetZ,
  computeRopeSag,
  createFixedRopeShadowGeometry,
  createFixedRopeTubeGeometry,
  estimateTagScreenHeightPx,
  getSharedKnotGeometry,
  getSharedKnotMaterial,
  getSharedRopeMaterial,
  getSharedRopeShadowMaterial,
  releaseRopeLabelTexture,
  updateRopeShadowGeometryInPlace,
  updateRopeTubeGeometryInPlace,
} from '../../utils/ropeGeometry';

export interface RopeFrameCache {
  anchorsByKey: Map<string, ConnectableAnchor>;
  surfaceItems: ConnectableBoundsItem[];
  makeKey: (kind: Rope['fromKind'], id: string) => string;
}

interface ConnectedRopeProps {
  rope: Rope;
  ropeOrder: number;
  isSelected: boolean;
  isHighlightedByItem: boolean;
  frameCacheRef: React.MutableRefObject<RopeFrameCache>;
}

const PIN_RADIUS_HIGHLIGHT_RATIO = 1.42;

let sharedTagUnitPlane: THREE.PlaneGeometry | null = null;
let sharedTagRivetGeom: THREE.SphereGeometry | null = null;

function getSharedTagUnitPlane(): THREE.PlaneGeometry {
  if (!sharedTagUnitPlane) {
    sharedTagUnitPlane = new THREE.PlaneGeometry(1, 1);
  }
  return sharedTagUnitPlane;
}

function getSharedTagRivetGeom(): THREE.SphereGeometry {
  if (!sharedTagRivetGeom) {
    sharedTagRivetGeom = new THREE.SphereGeometry(0.016, 8, 8);
  }
  return sharedTagRivetGeom;
}

function isPointerOverHigherPriorityHandle(
  worldX: number,
  worldY: number,
  camera: THREE.Camera,
  clientX: number,
  clientY: number,
  viewportW: number,
  viewportH: number
): boolean {
  const bounds = useBoardStore.getState().bounds;
  const cxBoard = (bounds.left + bounds.right) / 2;
  const cyBoard = (bounds.top + bounds.bottom) / 2;
  const outer = 0.36 - 0.05 + 0.14;
  const lx = bounds.left - outer;
  const rx = bounds.right + outer;
  const ty = bounds.top + outer;
  const by = bounds.bottom - outer;

  const boardHandles = [
    [cxBoard, ty],
    [cxBoard, by],
    [rx, cyBoard],
    [lx, cyBoard],
    [lx, ty],
    [rx, ty],
    [rx, by],
    [lx, by],
  ];
  for (let i = 0; i < boardHandles.length; i++) {
    if (Math.hypot(worldX - boardHandles[i][0], worldY - boardHandles[i][1]) <= 0.35) {
      return true;
    }
  }

  const checkBoxHandles = (
    cxCenter: number,
    cyCenter: number,
    hw: number,
    hh: number,
    rotation: number
  ) => {
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const corners = [
      [-hw, hh],
      [hw, hh],
      [hw, -hh],
      [-hw, -hh],
    ];
    const v = new THREE.Vector3();
    for (let i = 0; i < corners.length; i++) {
      const cx = cxCenter + corners[i][0] * cos - corners[i][1] * sin;
      const cy = cyCenter + corners[i][0] * sin + corners[i][1] * cos;
      if (Math.hypot(worldX - cx, worldY - cy) <= 0.24) {
        return true;
      }
      v.set(cx, cy, 0.05).project(camera);
      const sx = (v.x * 0.5 + 0.5) * viewportW;
      const sy = (-v.y * 0.5 + 0.5) * viewportH;
      if (Math.hypot(clientX - sx, clientY - sy) <= 24) {
        return true;
      }
    }
    return false;
  };

  const { selectedPhotoId, photos } = usePhotosStore.getState();
  if (selectedPhotoId) {
    const photo = photos.find((p) => p.id === selectedPhotoId);
    if (photo) {
      const dims = getPhotoDimensions(photo.width, photo.aspect);
      if (checkBoxHandles(photo.x, photo.y, dims.width / 2, dims.height / 2, photo.rotation)) {
        return true;
      }
    }
  }

  const { selectedDocumentId, pinnedDocs } = useDocumentsStore.getState();
  if (selectedDocumentId) {
    const doc = pinnedDocs.find((d) => d.id === selectedDocumentId);
    if (doc) {
      const dims = getDocumentStackDimensions(doc.width, doc.firstPageAspect);
      if (checkBoxHandles(doc.x, doc.y, dims.width / 2, dims.height / 2, doc.rotation)) {
        return true;
      }
    }
  }
  return false;
}

export function ConnectedRope({
  rope,
  ropeOrder,
  isSelected,
  isHighlightedByItem,
  frameCacheRef,
}: ConnectedRopeProps) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);

  const selectRope = useRopesStore((s) => s.selectRope);
  const ropeMode = useRopesStore((s) => s.ropeMode);

  const groupRef = useRef<THREE.Group>(null);
  const knotARef = useRef<THREE.Mesh>(null);
  const knotBRef = useRef<THREE.Mesh>(null);
  const tagGroupRef = useRef<THREE.Group>(null);

  const ropeGeom = useMemo(() => createFixedRopeTubeGeometry(), []);
  const hitGeom = useMemo(() => createFixedRopeTubeGeometry(), []);
  const highlightGeom = useMemo(() => createFixedRopeTubeGeometry(), []);
  const shadowGeom = useMemo(() => createFixedRopeShadowGeometry(), []);

  useEffect(() => {
    return () => {
      ropeGeom.dispose();
      hitGeom.dispose();
      highlightGeom.dispose();
      shadowGeom.dispose();
    };
  }, [ropeGeom, hitGeom, highlightGeom, shadowGeom]);

  const ropeMat = useMemo(
    () => getSharedRopeMaterial(rope.color, rope.thickness),
    [rope.color, rope.thickness]
  );
  const knotMat = useMemo(() => getSharedKnotMaterial(rope.color), [rope.color]);
  const knotGeom = useMemo(() => getSharedKnotGeometry(), []);
  const shadowMat = useMemo(() => getSharedRopeShadowMaterial(), []);

  const highlightMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: isSelected ? '#E0B86A' : '#C9A46A',
        transparent: true,
        opacity: isSelected ? 0.62 : 0.36,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    [isSelected]
  );

  useEffect(() => {
    return () => {
      highlightMat.dispose();
    };
  }, [highlightMat]);

  const cleanLabel = rope.label.trim();
  const labelInfo = useMemo(() => {
    if (!cleanLabel) return null;
    return acquireRopeLabelTexture(cleanLabel, rope.color);
  }, [cleanLabel, rope.color]);

  useEffect(() => {
    return () => {
      if (labelInfo) {
        releaseRopeLabelTexture(labelInfo.key);
      }
    };
  }, [labelInfo]);

  const tagHeightWorld = 0.25;
  const tagWidthWorld = labelInfo ? tagHeightWorld * labelInfo.aspect : 0.6;

  const tagUnitPlane = useMemo(() => getSharedTagUnitPlane(), []);
  const tagRivetGeom = useMemo(() => getSharedTagRivetGeom(), []);

  useEffect(() => {
    if (ropeMode && document.body.style.cursor === 'pointer') {
      document.body.style.cursor = '';
    }
    return () => {
      if (document.body.style.cursor === 'pointer') {
        document.body.style.cursor = '';
      }
    };
  }, [ropeMode]);
  // Imperative change detection tracking so idle ropes do zero vertex buffer work per frame
  const prevStateRef = useRef({
    ax: NaN,
    ay: NaN,
    az: NaN,
    bx: NaN,
    by: NaN,
    bz: NaN,
    thickness: '',
    slack: '',
    crossedZ: NaN,
    boardBottom: NaN,
    hasHighlight: false,
    valid: false,
  });

  const midRef = useRef({ x: 0, y: 0, z: 0.1 });
  const radius = ROPE_THICKNESS_RADIUS[rope.thickness];
  const knotRadius = radius * 1.48;
  // Sub-millimeter deterministic tie-breaker with renderOrder separation (no large item/rope scaling)
  const microZBias = (ropeOrder % 12) * 0.0004;
  const baseRenderOrder = ROPE_BASE_RENDER_ORDER + ropeOrder * ROPE_SLOTS_PER_ROPE;
  const isMultiSelected = useIsMultiSelected('rope', rope.id);
  const showHighlight = isSelected || isMultiSelected || isHighlightedByItem;

  useFrame(() => {
    const cache = frameCacheRef.current;
    const a = cache.anchorsByKey.get(cache.makeKey(rope.fromKind, rope.fromId));
    const b = cache.anchorsByKey.get(cache.makeKey(rope.toKind, rope.toId));

    if (!a || !b) {
      if (groupRef.current) groupRef.current.visible = false;
      prevStateRef.current.valid = false;
      return;
    }

    if (groupRef.current) groupRef.current.visible = true;

    const sag = computeRopeSag(a.x, a.y, b.x, b.y, rope.slack);
    const crossedZ = computeMaxCrossedSurfaceZ(
      a.x,
      a.y,
      b.x,
      b.y,
      sag,
      cache.surfaceItems,
      rope.fromId,
      rope.toId
    );

    const prev = prevStateRef.current;
    const currentBounds = useBoardStore.getState().bounds;
    const endpointsMoved =
      !prev.valid ||
      Math.abs(a.x - prev.ax) > 1e-4 ||
      Math.abs(a.y - prev.ay) > 1e-4 ||
      Math.abs(a.z - prev.az) > 1e-4 ||
      Math.abs(b.x - prev.bx) > 1e-4 ||
      Math.abs(b.y - prev.by) > 1e-4 ||
      Math.abs(b.z - prev.bz) > 1e-4 ||
      Math.abs(crossedZ - prev.crossedZ) > 1e-4 ||
      Math.abs(currentBounds.bottom - prev.boardBottom) > 1e-4 ||
      prev.thickness !== rope.thickness ||
      prev.slack !== rope.slack;

    if (endpointsMoved || (showHighlight && !prev.hasHighlight)) {
      const boardBounds = currentBounds;
      const aLifted = { x: a.x, y: a.y, z: a.z + microZBias };
      const bLifted = { x: b.x, y: b.y, z: b.z + microZBias };
      const midTargetZ = computeRopeMidTargetZ(aLifted, bLifted, crossedZ) + microZBias;

      const mid = updateRopeTubeGeometryInPlace(
        ropeGeom,
        aLifted,
        bLifted,
        radius,
        sag,
        midTargetZ,
        boardBounds,
        0
      );
      midRef.current = mid;

      const chord = Math.hypot(b.x - a.x, b.y - a.y);
      const pinTrimRatio = chord > 0.45 ? Math.min(0.16, 0.22 / chord) : 0;
      const isTouch =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      const hitRadius = isTouch ? ROPE_HIT_RADIUS_TOUCH : ROPE_HIT_RADIUS_MOUSE;

      updateRopeTubeGeometryInPlace(
        hitGeom,
        aLifted,
        bLifted,
        hitRadius,
        sag,
        midTargetZ,
        boardBounds,
        pinTrimRatio
      );

      if (showHighlight) {
        updateRopeTubeGeometryInPlace(
          highlightGeom,
          aLifted,
          bLifted,
          radius * PIN_RADIUS_HIGHLIGHT_RATIO,
          sag,
          midTargetZ,
          boardBounds,
          0
        );
      }

      updateRopeShadowGeometryInPlace(
        shadowGeom,
        aLifted,
        bLifted,
        radius * 1.15,
        sag,
        boardBounds
      );

      if (knotARef.current) {
        knotARef.current.position.set(aLifted.x, aLifted.y, aLifted.z);
        knotARef.current.scale.set(knotRadius, knotRadius, knotRadius * 0.8);
      }
      if (knotBRef.current) {
        knotBRef.current.position.set(bLifted.x, bLifted.y, bLifted.z);
        knotBRef.current.scale.set(knotRadius, knotRadius, knotRadius * 0.8);
      }

      if (tagGroupRef.current) {
        tagGroupRef.current.position.set(
          mid.x,
          mid.y,
          mid.z + radius + 0.018
        );
      }

      prev.ax = a.x;
      prev.ay = a.y;
      prev.az = a.z;
      prev.bx = b.x;
      prev.by = b.y;
      prev.bz = b.z;
      prev.crossedZ = crossedZ;
      prev.boardBottom = currentBounds.bottom;
      prev.thickness = rope.thickness;
      prev.slack = rope.slack;
      prev.hasHighlight = showHighlight;
      prev.valid = true;
    }

    if (tagGroupRef.current && labelInfo) {
      const m = midRef.current;
      const pxHeight = estimateTagScreenHeightPx(
        camera,
        m.x,
        m.y,
        m.z + radius + 0.018,
        tagHeightWorld,
        size.height
      );
      tagGroupRef.current.visible = pxHeight >= 10;
    }
  });

  const handleHitPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const draggingBoardHandle = useBoardStore.getState().draggingHandle;
    const resizingPhotoId = usePhotosStore.getState().resizingPhotoId;
    const resizingDocumentId = useDocumentsStore.getState().resizingDocumentId;
    const transformingShapeId = useShapesStore.getState().transformingShapeId;
    const higherHandle = isPointerOverHigherPriorityHandle(
      e.point.x,
      e.point.y,
      camera,
      e.clientX,
      e.clientY,
      size.width,
      size.height
    );

    if (
      !canSelectRopeHitTube({
        ropeMode,
        draggingBoardHandle,
        resizingPhotoId,
        resizingDocumentId,
        transformingShapeId,
        hasHigherPriorityHandleHit: higherHandle,
      })
    ) {
      return;
    }

    e.stopPropagation();
    if (isCtrlMultiSelectClick(e)) {
      toggleMultiSelectBoardObject('rope', rope.id);
      return;
    }
    const existingGroup = useGroupsStore.getState().findGroupForItem('rope', rope.id);
    if (existingGroup && existingGroup.members.length >= 2) {
      clearOtherLayerSelections();
      selectRope(null);
      useMultiSelectionStore.getState().setItems(existingGroup.members);
      return;
    }
    useMultiSelectionStore.getState().clearMultiSelection();
    clearOtherLayerSelections();
    selectRope(rope.id);
  };

  return (
    <group ref={groupRef} name={`rope-${rope.id}`}>
      {/* Cheap board-plane contact shadow */}
      <mesh
        geometry={shadowGeom}
        material={shadowMat}
        renderOrder={ROPE_SHADOW_RENDER_ORDER}
      />

      {/* Main 3D twisted cord tube */}
      <mesh
        geometry={ropeGeom}
        material={ropeMat}
        castShadow
        receiveShadow
        renderOrder={baseRenderOrder}
      />

      {/* End knots wrapping around each item's pin shaft */}
      <mesh
        ref={knotARef}
        geometry={knotGeom}
        material={knotMat}
        renderOrder={baseRenderOrder}
      />
      <mesh
        ref={knotBRef}
        geometry={knotGeom}
        material={knotMat}
        renderOrder={baseRenderOrder}
      />

      {/* Selected brass glow or light connected-item highlight */}
      {showHighlight && (
        <mesh
          geometry={highlightGeom}
          material={highlightMat}
          renderOrder={baseRenderOrder + 1}
        />
      )}

      {/* Wide invisible hit tube for easy clicking/tapping */}
      {!ropeMode && (
        <mesh
          geometry={hitGeom}
          userData={{ hitLayer: 'rope-hit-tube', id: rope.id }}
          onPointerDown={handleHitPointerDown}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (e.ctrlKey || e.metaKey) return;
            selectSingleBoardObject('rope', rope.id);
          }}
          onPointerEnter={() => {
            document.body.style.cursor = 'pointer';
          }}
          onPointerLeave={() => {
            document.body.style.cursor = '';
          }}
        >
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}

      {/* Cached Caveat paper label tag (hidden if < ~10px tall on screen, never HTML) */}
      {labelInfo && (
        <group
          ref={tagGroupRef}
          rotation={[0, 0, -0.04]}
          renderOrder={baseRenderOrder + 2}
        >
          <mesh
            geometry={tagUnitPlane}
            scale={[tagWidthWorld, tagHeightWorld, 1]}
            renderOrder={baseRenderOrder + 2}
          >
            <meshStandardMaterial
              map={labelInfo.texture}
              color="#ffffff"
              roughness={0.85}
              metalness={0.02}
              polygonOffset
              polygonOffsetFactor={-3}
              polygonOffsetUnits={-3}
            />
          </mesh>
          {/* Small top rivet on paper tag */}
          <mesh
            geometry={tagRivetGeom}
            position={[0, tagHeightWorld / 2 - 0.025, 0.008]}
            renderOrder={baseRenderOrder + 2}
          >
            <meshStandardMaterial
              color={ROPE_COLORS[rope.color].hex}
              roughness={0.4}
              metalness={0.2}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}
