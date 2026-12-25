import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';
import { BOARD_FRONT_Z } from '../../types/note';
import {
  ROPE_MODE_OUTLINE_RENDER_ORDER,
  ROPE_PREVIEW_RENDER_ORDER,
  ROPE_PROXY_RENDER_ORDER,
} from '../../utils/layerOrder';
import type { RopeEndpointRef } from '../../types/rope';
import {
  type ConnectableAnchor,
  buildLiveConnectableSnapshot,
  makeConnectableKey,
} from '../../utils/connectables';
import {
  ROPE_PIN_ATTACH_Z_OFFSET,
} from '../../utils/connectables';
import {
  computeMaxCrossedSurfaceZ,
  computeRopeMidTargetZ,
  computeRopeSag,
  createFixedRopeTubeGeometry,
  updateRopeTubeGeometryInPlace,
} from '../../utils/ropeGeometry';
import { ConnectedRope, type RopeFrameCache } from './ConnectedRope';

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

const DRAG_CLICK_THRESHOLD_PX = 4;

let unitOutlineGeom: THREE.EdgesGeometry | null = null;
let unitProxyPlane: THREE.PlaneGeometry | null = null;

function getUnitOutlineGeom(): THREE.EdgesGeometry {
  if (!unitOutlineGeom) {
    const base = new THREE.PlaneGeometry(1, 1);
    unitOutlineGeom = new THREE.EdgesGeometry(base);
    base.dispose();
  }
  return unitOutlineGeom;
}

function getUnitProxyPlane(): THREE.PlaneGeometry {
  if (!unitProxyPlane) {
    unitProxyPlane = new THREE.PlaneGeometry(1, 1);
  }
  return unitProxyPlane;
}

export function findConnectableAtWorldPoint(
  worldX: number,
  worldY: number,
  anchors: Iterable<ConnectableAnchor>
): ConnectableAnchor | null {
  // Check topmost items last -> highest itemZ wins if stacked
  let best: ConnectableAnchor | null = null;
  for (const anchor of anchors) {
    const dx = worldX - anchor.centerX;
    const dy = worldY - anchor.centerY;
    const cos = Math.cos(anchor.rotation);
    const sin = Math.sin(anchor.rotation);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    if (
      Math.abs(lx) <= anchor.width * 0.5 &&
      Math.abs(ly) <= anchor.height * 0.5
    ) {
      if (!best || anchor.itemZ >= best.itemZ) {
        best = anchor;
      }
    }
  }
  return best;
}

export function RopesLayer() {
  const ropes = useRopesStore((s) => s.ropes);
  const ropeMode = useRopesStore((s) => s.ropeMode);
  const pendingFrom = useRopesStore((s) => s.pendingFrom);
  const selectedRopeId = useRopesStore((s) => s.selectedRopeId);
  const startRopeDrag = useRopesStore((s) => s.startRopeDrag);
  const endRopeDrag = useRopesStore((s) => s.endRopeDrag);
  const setPendingFrom = useRopesStore((s) => s.setPendingFrom);
  const createRope = useRopesStore((s) => s.createRope);
  const cancelRopeAction = useRopesStore((s) => s.cancelRopeAction);

  const notes = useNotesStore((s) => s.notes);
  const selectedNoteId = useNotesStore((s) => s.selectedNoteId);
  const photos = usePhotosStore((s) => s.photos);
  const selectedPhotoId = usePhotosStore((s) => s.selectedPhotoId);
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const selectedDocumentId = useDocumentsStore((s) => s.selectedDocumentId);

  const { camera, gl } = useThree();
  const [hoveredEndpointKey, setHoveredEndpointKey] = useState<string | null>(null);

  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const pointerNdcRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const intersectVec = useMemo(() => new THREE.Vector3(), []);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  // Clean up any active rope drag listener on unmount
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // Reset hover highlight whenever rope mode turns off
  useEffect(() => {
    if (!ropeMode) {
      setHoveredEndpointKey(null);
      document.body.style.cursor = '';
    }
  }, [ropeMode]);

  // Shared live snapshot rebuilt ONLY when notes/photos/docs/textBoxes/shapes arrays actually change
  const lastSnapshotInputsRef = useRef<{
    notes: typeof notes | null;
    photos: typeof photos | null;
    docs: typeof pinnedDocs | null;
    textBoxes: unknown;
    shapes: unknown;
  }>({ notes: null, photos: null, docs: null, textBoxes: null, shapes: null });

  const frameCacheRef = useRef<RopeFrameCache>({
    anchorsByKey: new Map(),
    surfaceItems: [],
    makeKey: makeConnectableKey,
  });

  const syncLiveSnapshot = useCallback(() => {
    const curNotes = useNotesStore.getState().notes;
    const curPhotos = usePhotosStore.getState().photos;
    const curDocs = useDocumentsStore.getState().pinnedDocs;
    const curTextBoxes = useTextBoxesStore.getState().textBoxes;
    const curShapes = useShapesStore.getState().shapes;
    if (
      lastSnapshotInputsRef.current.notes !== curNotes ||
      lastSnapshotInputsRef.current.photos !== curPhotos ||
      lastSnapshotInputsRef.current.docs !== curDocs ||
      lastSnapshotInputsRef.current.textBoxes !== curTextBoxes ||
      lastSnapshotInputsRef.current.shapes !== curShapes
    ) {
      const snap = buildLiveConnectableSnapshot(curNotes, curPhotos, curDocs);
      frameCacheRef.current.anchorsByKey = snap.anchorsByKey;
      frameCacheRef.current.surfaceItems = snap.surfaceItems;
      lastSnapshotInputsRef.current.notes = curNotes;
      lastSnapshotInputsRef.current.photos = curPhotos;
      lastSnapshotInputsRef.current.docs = curDocs;
      lastSnapshotInputsRef.current.textBoxes = curTextBoxes;
      lastSnapshotInputsRef.current.shapes = curShapes;
    }
  }, []);

  // Ensure initial sync on first render/prop change
  syncLiveSnapshot();

  // Keep pointer NDC updated while mouse/touch moves so camera pans/orbits keep preview smooth
  useEffect(() => {
    if (!ropeMode) return;
    const onPointerMove = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdcRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdcRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      pointerNdcRef.current.active = true;
    };
    window.addEventListener('pointermove', onPointerMove);
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, [ropeMode, gl]);

  // Preview rope mesh (fixed pre-allocated geometry updated in-place on useFrame)
  const previewMeshRef = useRef<THREE.Mesh>(null);
  const previewGeom = useMemo(() => createFixedRopeTubeGeometry(), []);
  const previewMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#D9433B',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    []
  );

  useEffect(() => {
    return () => {
      previewGeom.dispose();
      previewMat.dispose();
    };
  }, [previewGeom, previewMat]);

  const ndcScratch = useMemo(() => new THREE.Vector2(), []);

  useFrame(() => {
    syncLiveSnapshot();

    // Update live preview rope if pendingFrom is active in ropeMode
    const mesh = previewMeshRef.current;
    const state = useRopesStore.getState();
    if (!state.ropeMode || !state.pendingFrom || !pointerNdcRef.current.active) {
      if (mesh) mesh.visible = false;
      return;
    }

    const fromAnchor = frameCacheRef.current.anchorsByKey.get(
      makeConnectableKey(state.pendingFrom.kind, state.pendingFrom.id)
    );
    if (!fromAnchor) {
      if (mesh) mesh.visible = false;
      return;
    }

    ndcScratch.set(pointerNdcRef.current.x, pointerNdcRef.current.y);
    raycaster.setFromCamera(ndcScratch, camera);
    if (!raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectVec)) {
      if (mesh) mesh.visible = false;
      return;
    }

    const bounds = useBoardStore.getState().bounds;
    const clampedX = Math.max(bounds.left + 0.08, Math.min(bounds.right - 0.08, intersectVec.x));
    const clampedY = Math.max(bounds.bottom + 0.08, Math.min(bounds.top - 0.08, intersectVec.y));

    const hovered = findConnectableAtWorldPoint(
      clampedX,
      clampedY,
      frameCacheRef.current.anchorsByKey.values()
    );
    const targetPt =
      hovered &&
      !(hovered.kind === state.pendingFrom.kind && hovered.id === state.pendingFrom.id)
        ? { x: hovered.x, y: hovered.y, z: hovered.z }
        : {
            x: clampedX,
            y: clampedY,
            z: BOARD_FRONT_Z + 0.018 + ROPE_PIN_ATTACH_Z_OFFSET,
          };

    const sag = computeRopeSag(fromAnchor.x, fromAnchor.y, targetPt.x, targetPt.y, 'slack');
    const crossedZ = computeMaxCrossedSurfaceZ(
      fromAnchor.x,
      fromAnchor.y,
      targetPt.x,
      targetPt.y,
      sag,
      frameCacheRef.current.surfaceItems,
      fromAnchor.id,
      hovered?.id
    );
    const midTargetZ = computeRopeMidTargetZ(fromAnchor, targetPt, crossedZ);

    updateRopeTubeGeometryInPlace(
      previewGeom,
      fromAnchor,
      targetPt,
      0.017,
      sag,
      midTargetZ,
      bounds,
      0
    );
    if (mesh) mesh.visible = true;
  });

  // Collect snapshot anchors for rendering rope-mode hit proxies when ropeMode is enabled
  const connectableAnchors = useMemo(() => {
    if (!ropeMode) return [];
    const snap = buildLiveConnectableSnapshot(notes, photos, pinnedDocs);
    return Array.from(snap.anchorsByKey.values());
  }, [ropeMode, notes, photos, pinnedDocs]);

  const outlineGeom = useMemo(() => getUnitOutlineGeom(), []);
  const proxyPlaneGeom = useMemo(() => getUnitProxyPlane(), []);

  const handleProxyPointerDown = useCallback(
    (anchor: ConnectableAnchor, e: ThreeEvent<PointerEvent>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (!useRopesStore.getState().ropeMode) return;
      if (useBoardStore.getState().draggingHandle !== null) return;

      e.stopPropagation();
      dragCleanupRef.current?.();

      const endpoint: RopeEndpointRef = { kind: anchor.kind, id: anchor.id };
      const hadPendingBefore = useRopesStore.getState().pendingFrom;
      const pointerId = e.pointerId;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      let maxMovedPx = 0;

      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pointerNdcRef.current.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdcRef.current.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        pointerNdcRef.current.active = true;
      }

      startRopeDrag(endpoint, { x: anchor.x, y: anchor.y });

      const cleanup = () => {
        window.removeEventListener('pointermove', onWinMove);
        window.removeEventListener('pointerup', onWinUp, true);
        window.removeEventListener('pointercancel', onWinCancel, true);
        dragCleanupRef.current = null;
      };

      const onWinMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const d = Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY);
        if (d > maxMovedPx) maxMovedPx = d;

        const r = gl.domElement.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const nx = ((ev.clientX - r.left) / r.width) * 2 - 1;
          const ny = -((ev.clientY - r.top) / r.height) * 2 + 1;
          pointerNdcRef.current.x = nx;
          pointerNdcRef.current.y = ny;
          pointerNdcRef.current.active = true;

          ndcScratch.set(nx, ny);
          raycaster.setFromCamera(ndcScratch, camera);
          if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectVec)) {
            syncLiveSnapshot();
            const hovered = findConnectableAtWorldPoint(
              intersectVec.x,
              intersectVec.y,
              frameCacheRef.current.anchorsByKey.values()
            );
            setHoveredEndpointKey(
              hovered ? makeConnectableKey(hovered.kind, hovered.id) : null
            );
          }
        }
      };

      const onWinUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        endRopeDrag();

        const d = Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY);
        if (d > maxMovedPx) maxMovedPx = d;

        if (maxMovedPx <= DRAG_CLICK_THRESHOLD_PX) {
          // Click/tap mode
          if (!hadPendingBefore) {
            setPendingFrom(endpoint);
          } else {
            createRope(hadPendingBefore, endpoint);
          }
          return;
        }

        // Drag-to-connect mode: resolve target under pointer on drop
        const r = gl.domElement.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) {
          cancelRopeAction();
          return;
        }
        ndcScratch.set(
          ((ev.clientX - r.left) / r.width) * 2 - 1,
          -((ev.clientY - r.top) / r.height) * 2 + 1
        );
        raycaster.setFromCamera(ndcScratch, camera);
        if (!raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, intersectVec)) {
          cancelRopeAction();
          return;
        }

        syncLiveSnapshot();
        const dropTarget = findConnectableAtWorldPoint(
          intersectVec.x,
          intersectVec.y,
          frameCacheRef.current.anchorsByKey.values()
        );
        if (
          !dropTarget ||
          (dropTarget.kind === endpoint.kind && dropTarget.id === endpoint.id)
        ) {
          // Dropping back on empty board or starting pin cancels calmly without error
          cancelRopeAction();
          return;
        }

        createRope(endpoint, { kind: dropTarget.kind, id: dropTarget.id });
      };

      const onWinCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        endRopeDrag();
        cancelRopeAction();
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onWinMove);
      window.addEventListener('pointerup', onWinUp, true);
      window.addEventListener('pointercancel', onWinCancel, true);
    },
    [
      gl,
      camera,
      raycaster,
      ndcScratch,
      intersectVec,
      syncLiveSnapshot,
      startRopeDrag,
      endRopeDrag,
      setPendingFrom,
      createRope,
      cancelRopeAction,
    ]
  );

  return (
    <group name="ropes-layer">
      {/* Live committed ropes */}
      {ropes.map((rope, idx) => {
        const isHighlightedByItem =
          !ropeMode &&
          ((selectedNoteId !== null &&
            ((rope.fromKind === 'note' && rope.fromId === selectedNoteId) ||
              (rope.toKind === 'note' && rope.toId === selectedNoteId))) ||
            (selectedPhotoId !== null &&
              ((rope.fromKind === 'photo' && rope.fromId === selectedPhotoId) ||
                (rope.toKind === 'photo' && rope.toId === selectedPhotoId))) ||
            (selectedDocumentId !== null &&
              ((rope.fromKind === 'document' && rope.fromId === selectedDocumentId) ||
                (rope.toKind === 'document' && rope.toId === selectedDocumentId))));

        return (
          <ConnectedRope
            key={rope.id}
            rope={rope}
            ropeOrder={idx}
            isSelected={!ropeMode && selectedRopeId === rope.id}
            isHighlightedByItem={isHighlightedByItem}
            frameCacheRef={frameCacheRef}
          />
        );
      })}

      {/* Live preview rope when pending source item is chosen in Rope Mode */}
      <mesh
        ref={previewMeshRef}
        geometry={previewGeom}
        material={previewMat}
        visible={false}
        renderOrder={ROPE_PREVIEW_RENDER_ORDER}
      />

      {/* Rope Mode item proxies & brass connection highlights */}
      {ropeMode &&
        connectableAnchors.map((anchor) => {
          const key = makeConnectableKey(anchor.kind, anchor.id);
          const isPendingSource =
            pendingFrom !== null &&
            pendingFrom.kind === anchor.kind &&
            pendingFrom.id === anchor.id;
          const isHoveredTarget = hoveredEndpointKey === key;

          return (
            <group
              key={key}
              position={[anchor.centerX, anchor.centerY, anchor.itemZ + 0.095]}
              rotation={[0, 0, anchor.rotation]}
            >
              {/* Invisible proxy blocks normal item drag/resize/edit cleanly in rope mode */}
              <mesh
                geometry={proxyPlaneGeom}
                scale={[anchor.width, anchor.height, 1]}
                renderOrder={ROPE_PROXY_RENDER_ORDER}
                onPointerDown={(e) => handleProxyPointerDown(anchor, e)}
                onPointerEnter={() => {
                  setHoveredEndpointKey(key);
                  document.body.style.cursor = 'crosshair';
                }}
                onPointerLeave={() => {
                  setHoveredEndpointKey((cur) => (cur === key ? null : cur));
                  document.body.style.cursor = '';
                }}
              >
                <meshBasicMaterial transparent opacity={0} depthWrite={false} />
              </mesh>

              {(isPendingSource || isHoveredTarget) && (
                <lineSegments
                  geometry={outlineGeom}
                  scale={[anchor.width + 0.1, anchor.height + 0.1, 1]}
                  position={[0, 0, 0.01]}
                  renderOrder={ROPE_MODE_OUTLINE_RENDER_ORDER}
                >
                  <lineBasicMaterial
                    color={isPendingSource ? '#C9A46A' : '#EAD9B0'}
                  />
                </lineSegments>
              )}
            </group>
          );
        })}
    </group>
  );
}
