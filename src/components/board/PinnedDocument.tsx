import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Layers,
  Trash2,
  ZoomIn,
} from 'lucide-react';
import { LayerOrderButtons } from '../ui/LayerOrderButtons';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import {
  DEFAULT_STACK_FLIP_STATE,
  useDocumentFlipStore,
} from '../../store/useDocumentFlipStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useIsMultiSelected } from '../../store/useMultiSelectionStore';
import { useNotesStore } from '../../store/useNotesStore';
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
import { type PinnedDocument as PinnedDocumentType } from '../../types/document';
import { BOARD_FRONT_Z, getNoteDimensions } from '../../types/note';
import { getPhotoDimensions } from '../../types/photo';
import { buildLiveConnectableSnapshot, makeConnectableKey } from '../../utils/connectables';
import {
  type PageTurnClearanceResult,
  type PureTurnControllerState,
  type TurnObstacleBox,
  type TurnRopeSegment,
  beginPureTurn,
  cancelPureTurn,
  computePageTurnClearance,
  createPureTurnControllerState,
  getRotatedRectWorldBox,
  stepPureTurn,
} from '../../utils/documentPageTurn';
import {
  createDocumentClickController,
  getDocumentStackDimensions,
} from '../../utils/documentBounds';
import { defaultDocumentStorage } from '../../utils/documentStorage';
import {
  DOC_BOARD_CLOSEUP_RES_PX,
  DOC_DEFAULT_RES_PX,
  DOC_HIGH_RES_DEBOUNCE_MS,
  DOC_LOW_RES_PX,
  DOC_ULTRA_HIGH_RES_PX,
  DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES,
  type PageTurnUniforms,
  acquireCachedDocumentPageTexture,
  acquireDocTurnSharedResources,
  acquireDocumentBadgeTexture,
  acquireDocumentTitleTabTexture,
  computeProjectedDocumentPhysicalPx,
  configurePageTurnStandardMaterial,
  getDocCornerHandleGeometry,
  getDocPaperClipGeometry,
  getDocTurnPlaneGeometry,
  getDocTurnShadowTexture,
  getDocUnitOutlineGeometry,
  getDocUnitPlaneGeometry,
  getDocumentPageTextureKey,
  getDocumentPlaceholderTexture,
  getDocumentTextureCacheMemoryBytes,
  releaseDocTurnSharedResources,
  releaseDocumentPageTexture,
  releaseDocumentSmallTexture,
  renderAndCacheDocumentPageTexture,
  selectBoardDocumentLodTier,
} from '../../utils/documentTextures';
import {
  canInteractWithDocumentBody,
  canInteractWithDocumentCornerHandle,
} from '../../utils/inputPriority';
import { layerSlot } from '../../utils/layerOrder';
import {
  getNoteShadowTexture,
  getPinHeadGeometry,
  getPinShaftGeometry,
} from '../../utils/noteTextures';

interface PinnedDocumentProps {
  doc: PinnedDocumentType;
  title: string;
  stackRank: number;
  totalLayerCount?: number;
  isSelected: boolean;
  onStartDrag: (stackId: string, grabOffsetX: number, grabOffsetY: number) => void;
  onStartResize: (stackId: string) => void;
  onEditPages: (stackId: string) => void;
  onDuplicate: (stackId: string) => void;
  onRequestDelete: (stackId: string) => void;
}

const BOARD_FRONT_PLANE = new THREE.Plane(
  new THREE.Vector3(0, 0, 1),
  -BOARD_FRONT_Z
);

const CORNERS: Array<{
  id: 'nw' | 'ne' | 'se' | 'sw';
  sx: number;
  sy: number;
  cursor: string;
}> = [
  { id: 'nw', sx: -1, sy: 1, cursor: 'nwse-resize' },
  { id: 'se', sx: 1, sy: -1, cursor: 'nwse-resize' },
  { id: 'ne', sx: 1, sy: 1, cursor: 'nesw-resize' },
  { id: 'sw', sx: -1, sy: -1, cursor: 'nesw-resize' },
];

export function PinnedDocument({
  doc,
  title,
  stackRank,
  totalLayerCount = Math.max(1, stackRank + 1),
  isSelected,
  onStartDrag,
  onStartResize,
  onEditPages,
  onDuplicate,
  onRequestDelete,
}: PinnedDocumentProps) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const raycaster = useThree((s) => s.raycaster);
  const size = useThree((s) => s.size);
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const zoomToNote = useCameraStore((s) => s.zoomToNote);
  const markBlobMissing = useDocumentsStore((s) => s.markBlobMissing);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const isAnyDialogOpen = useIsAnyDialogOpen();
  const isLayerHovered = useLayerHistoryStore(
    (s) => s.hoveredLayerItem?.kind === 'document' && s.hoveredLayerItem.id === doc.id
  );
  const isMultiSelected = useIsMultiSelected('document', doc.id);
  const hasSelectionOutline = isSelected || isMultiSelected;

  const flipState = useDocumentFlipStore(
    (s) => s.byStackId[doc.id] ?? DEFAULT_STACK_FLIP_STATE
  );
  const flipNext = useDocumentFlipStore((s) => s.flipNext);
  const flipPrev = useDocumentFlipStore((s) => s.flipPrev);
  const finishFlip = useDocumentFlipStore((s) => s.finishFlip);

  const currentIndex = Math.max(0, Math.min(doc.pages.length - 1, flipState.pageIndex));
  const currentPageNum = doc.pages[currentIndex] ?? 1;
  const fromPageNum = doc.pages[flipState.fromPageIndex] ?? currentPageNum;

  const dims = getDocumentStackDimensions(doc.width, doc.firstPageAspect);

  // Lazy load original PDF Blob from IndexedDB "beboard-documents"
  const [blob, setBlob] = useState<Blob | null>(null);
  const [blobStatus, setBlobStatus] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    let active = true;
    setBlobStatus('loading');
    defaultDocumentStorage
      .load(doc.documentId)
      .then((loaded) => {
        if (!active) return;
        if (loaded) {
          setBlob(loaded);
          setBlobStatus('ready');
          markBlobMissing(doc.documentId, false);
        } else {
          setBlob(null);
          setBlobStatus('missing');
          markBlobMissing(doc.documentId, true);
        }
      })
      .catch(() => {
        if (!active) return;
        setBlob(null);
        setBlobStatus('missing');
        markBlobMissing(doc.documentId, true);
      });
    return () => {
      active = false;
    };
  }, [doc.documentId, markBlobMissing]);

  // Camera-aware adaptive LOD with hysteresis + debounce (never calls setState every frame)
  const [targetRenderRes, setTargetRenderRes] = useState<number>(() =>
    isSelected ? DOC_DEFAULT_RES_PX : DOC_LOW_RES_PX
  );
  const [isInView, setIsInView] = useState(true);

  const desiredResRef = useRef<number>(targetRenderRes);
  const visRef = useRef(true);
  const resDebounceRef = useRef<number | null>(null);
  const isBusyRef = useRef(false);

  const frustumRef = useMemo(() => new THREE.Frustum(), []);
  const projScreenMat = useMemo(() => new THREE.Matrix4(), []);
  const docSphere = useMemo(() => new THREE.Sphere(), []);
  const scratchCorners = useMemo<
    [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]
  >(
    () => [
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
    ],
    []
  );
  const maxTextureSize = Math.max(512, gl.capabilities.maxTextureSize || 4096);

  // Turning page mesh refs, shader uniforms & clearance snapshot (updated imperatively in useFrame)
  const turnMeshRef = useRef<THREE.Mesh>(null);
  const turnShadowMeshRef = useRef<THREE.Mesh>(null);
  const turnShadowMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const turnControllerRef = useRef<PureTurnControllerState>(
    createPureTurnControllerState('next')
  );
  const turnClearanceRef = useRef<PageTurnClearanceResult | null>(null);
  const [turnDisabledByClearance, setTurnDisabledByClearance] = useState(false);

  const turnMaterial = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.78,
      metalness: 0.01,
    });
    configurePageTurnStandardMaterial(mat);
    return mat;
  }, []);

  useEffect(() => {
    acquireDocTurnSharedResources();
    return () => {
      turnMaterial.dispose();
      releaseDocTurnSharedResources();
    };
  }, [turnMaterial]);

  const slot = layerSlot(stackRank, 'document', totalLayerCount);
  const stackZ = slot.z;
  const baseRenderOrder = slot.baseRenderOrder;

  const draggingDocId = useDocumentsStore((s) => s.draggingDocumentId);
  const resizingDocId = useDocumentsStore((s) => s.resizingDocumentId);
  const draggingHandle = useBoardStore((s) => s.draggingHandle);
  isBusyRef.current =
    draggingDocId !== null || resizingDocId !== null || draggingHandle !== null;

  useFrame(({ camera }) => {
    projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustumRef.setFromProjectionMatrix(projScreenMat);
    docSphere.center.set(doc.x, doc.y, stackZ);
    docSphere.radius = Math.hypot(dims.width, dims.height) * 0.65;

    const visibleNow = frustumRef.intersectsSphere(docSphere);
    if (visibleNow !== visRef.current) {
      visRef.current = visibleNow;
      setIsInView(visibleNow);
    }

    if (visibleNow && !isBusyRef.current) {
      const physicalLongSidePx = computeProjectedDocumentPhysicalPx({
        docX: doc.x,
        docY: doc.y,
        docZ: stackZ,
        width: dims.width,
        height: dims.height,
        rotation: doc.rotation,
        camera,
        viewportW: size.width,
        viewportH: size.height,
        dpr: gl.getPixelRatio(),
        scratchCorners,
      });

      const nextTier = selectBoardDocumentLodTier({
        physicalLongSidePx,
        currentTier: desiredResRef.current,
        isSelected,
        maxTextureSize,
        cacheBytes: getDocumentTextureCacheMemoryBytes(),
        budgetBytes: DOCUMENT_TEXTURE_MEMORY_BUDGET_BYTES,
      });

      if (nextTier !== desiredResRef.current) {
        desiredResRef.current = nextTier;
        if (resDebounceRef.current !== null) {
          window.clearTimeout(resDebounceRef.current);
        }
        const delayMs =
          nextTier > DOC_DEFAULT_RES_PX
            ? DOC_HIGH_RES_DEBOUNCE_MS
            : isSelected
              ? 80
              : 240;
        resDebounceRef.current = window.setTimeout(() => {
          resDebounceRef.current = null;
          setTargetRenderRes((cur) =>
            cur === desiredResRef.current ? cur : desiredResRef.current
          );
        }, delayMs);
      }
    }

    // Realistic 780ms ease-in-out cylinder page curl (waits up to 1000ms for incoming texture)
    if (flipState.animating) {
      const reduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const curReady = Boolean(
        currentKeyRef.current?.startsWith(`${doc.documentId}::p${currentPageNum}::`)
      );
      const secReady = Boolean(
        flipOverlayKeyRef.current?.startsWith(`${doc.documentId}::p${fromPageNum}::`)
      );
      const bothReady = curReady && secReady;
      const nowMs = performance.now();

      if (turnControllerRef.current.phase === 'idle') {
        turnControllerRef.current = beginPureTurn(
          turnControllerRef.current,
          flipState.direction === 'prev' ? 'prev' : 'next',
          nowMs,
          bothReady,
          reduced
        );
      } else {
        turnControllerRef.current = stepPureTurn(
          turnControllerRef.current,
          nowMs,
          bothReady
        );
      }

      const st = turnControllerRef.current;
      const clr = turnClearanceRef.current;

      if (st.phase === 'done' || clr?.mode === 'none') {
        turnControllerRef.current = createPureTurnControllerState('next');
        finishFlip(doc.id);
      } else if (turnMeshRef.current && clr) {
        const uniforms = turnMaterial.userData.turnUniforms as
          | PageTurnUniforms
          | undefined;
        const p = st.phase === 'waiting' ? (st.direction === 'prev' ? 1 : 0) : st.progress;

        if (uniforms) {
          uniforms.uProgress.value = p;
          uniforms.uMode.value = clr.shaderHingeMode;
          uniforms.uPageSize.value.set(dims.width, dims.height);
          uniforms.uRadius.value = clr.radius;
          uniforms.uMaxSwingOut.value = clr.maxSwingOut;
        }

        // Smoothly tuck opacity only during final 10% behind binding edge
        const endFade = p > 0.9 ? (p - 0.9) / 0.1 : 0;
        turnMaterial.opacity = Math.max(0.08, 1 - endFade * 0.92);

        // Drive soft moving cast shadow along active crease
        if (turnShadowMeshRef.current && turnShadowMatRef.current) {
          const shadowVis = st.phase === 'turning';
          turnShadowMeshRef.current.visible = shadowVis && isInView;
          if (shadowVis) {
            const strength = Math.sin(Math.max(0, Math.min(1, p)) * Math.PI);
            turnShadowMatRef.current.opacity = strength * 0.55;
            const spanBand = Math.max(0.32, clr.radius * 2.5);
            if (clr.shaderHingeMode === 0) {
              const sY = -dims.height * 0.45 + p * (dims.height * 0.82);
              turnShadowMeshRef.current.position.set(0, sY, 0.0035);
              turnShadowMeshRef.current.scale.set(dims.width * 0.98, spanBand, 1);
            } else {
              const sX = dims.width * 0.45 - p * (dims.width * 0.82);
              turnShadowMeshRef.current.position.set(sX, 0, 0.0035);
              turnShadowMeshRef.current.scale.set(spanBand, dims.height * 0.98, 1);
            }
          }
        }
      }
    }
  });

  // Cancel any pending LOD timer cleanly on unmount or drag start
  useEffect(() => {
    if (isBusyRef.current && resDebounceRef.current !== null) {
      window.clearTimeout(resDebounceRef.current);
      resDebounceRef.current = null;
    }
    return () => {
      if (resDebounceRef.current !== null) {
        window.clearTimeout(resDebounceRef.current);
        resDebounceRef.current = null;
      }
    };
  }, [draggingDocId, resizingDocId, draggingHandle]);

  // Reset flip & release overlay texture safely if component unmounts or pages change mid-turn
  useEffect(() => {
    return () => {
      turnControllerRef.current = cancelPureTurn(turnControllerRef.current);
      turnClearanceRef.current = null;
      if (flipOverlayKeyRef.current) {
        releaseDocumentPageTexture(flipOverlayKeyRef.current);
        flipOverlayKeyRef.current = null;
      }
      finishFlip(doc.id);
    };
  }, [doc.id, doc.pages, finishFlip]);

  // Current page texture state (keeps prior texture displayed smoothly until replacement renders)
  const [currentTex, setCurrentTex] = useState<THREE.CanvasTexture | null>(null);
  const currentKeyRef = useRef<string | null>(null);
  const [pageError, setPageError] = useState(false);

  // Turning animation secondary page texture (fromPage when flipping)
  const [flipOverlayTex, setFlipOverlayTex] = useState<THREE.CanvasTexture | null>(null);
  const flipOverlayKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isInView || !blob) {
      if (!isInView && currentKeyRef.current) {
        releaseDocumentPageTexture(currentKeyRef.current);
        currentKeyRef.current = null;
        setCurrentTex(null);
      }
      return;
    }

    const ac = new AbortController();
    const targetRes = targetRenderRes;
    const baseKey = getDocumentPageTextureKey(
      doc.documentId,
      currentPageNum,
      targetRes,
      doc.firstPageAspect
    );

    if (currentKeyRef.current === baseKey) {
      return;
    }

    // Immediate ref-count-safe swap on exact cache hit (zero blank/white flash)
    const cachedTex = acquireCachedDocumentPageTexture(baseKey);
    if (cachedTex) {
      const prevKey = currentKeyRef.current;
      currentKeyRef.current = baseKey;
      setCurrentTex(cachedTex);
      setPageError(false);
      if (prevKey && prevKey !== baseKey) {
        releaseDocumentPageTexture(prevKey);
      }
      return;
    }

    // If page just switched and targetRes isn't cached yet, swap immediately to any cached lower tier
    // for the *new* page so stale previous-page content never lingers while upgrading cleanly.
    const pagePrefix = `${doc.documentId}::p${currentPageNum}::`;
    if (!currentKeyRef.current || !currentKeyRef.current.startsWith(pagePrefix)) {
      for (const fallbackTier of [
        DOC_BOARD_CLOSEUP_RES_PX,
        DOC_ULTRA_HIGH_RES_PX,
        DOC_DEFAULT_RES_PX,
        DOC_LOW_RES_PX,
      ]) {
        if (fallbackTier === targetRes) continue;
        const altKey = getDocumentPageTextureKey(
          doc.documentId,
          currentPageNum,
          fallbackTier,
          doc.firstPageAspect
        );
        const altTex = acquireCachedDocumentPageTexture(altKey);
        if (altTex) {
          const prevKey = currentKeyRef.current;
          currentKeyRef.current = altKey;
          setCurrentTex(altTex);
          setPageError(false);
          if (prevKey && prevKey !== altKey) {
            releaseDocumentPageTexture(prevKey);
          }
          break;
        }
      }
    }

    const priority = targetRes > DOC_DEFAULT_RES_PX ? 36 : isSelected ? 26 : 14;
    void renderAndCacheDocumentPageTexture({
      docId: doc.documentId,
      blob,
      pageNumber: currentPageNum,
      longSidePx: targetRes,
      sheetRatioHW: doc.firstPageAspect,
      priority,
      maxAniso,
      signal: ac.signal,
    }).then((res) => {
      if (ac.signal.aborted) {
        if (res) releaseDocumentPageTexture(res.key);
        return;
      }
      if (!res) {
        if (!currentKeyRef.current) setPageError(true);
        return;
      }
      const oldKey = currentKeyRef.current;
      currentKeyRef.current = res.key;
      setCurrentTex(res.texture);
      setPageError(false);
      if (oldKey && oldKey !== res.key) {
        releaseDocumentPageTexture(oldKey);
      }
    });

    return () => {
      ac.abort();
    };
  }, [
    doc.documentId,
    doc.firstPageAspect,
    currentPageNum,
    targetRenderRes,
    isInView,
    blob,
    isSelected,
    maxAniso,
  ]);

  useEffect(() => {
    return () => {
      if (currentKeyRef.current) {
        releaseDocumentPageTexture(currentKeyRef.current);
        currentKeyRef.current = null;
      }
    };
  }, []);

  // Pre-cache ONLY prev & next pages for the SELECTED stack (Addition #1)
  useEffect(() => {
    if (!isSelected || !isInView || !blob || doc.pages.length <= 1) return;

    const ac = new AbortController();
    const neighborKeys: string[] = [];
    const neighbors = [currentIndex - 1, currentIndex + 1].filter(
      (idx) => idx >= 0 && idx < doc.pages.length
    );

    for (const idx of neighbors) {
      const pNum = doc.pages[idx];
      void renderAndCacheDocumentPageTexture({
        docId: doc.documentId,
        blob,
        pageNumber: pNum,
        longSidePx: DOC_LOW_RES_PX,
        sheetRatioHW: doc.firstPageAspect,
        priority: 6,
        maxAniso,
        signal: ac.signal,
      }).then((res) => {
        if (!res) return;
        if (ac.signal.aborted) {
          releaseDocumentPageTexture(res.key);
          return;
        }
        neighborKeys.push(res.key);
      });
    }

    return () => {
      ac.abort();
      for (const k of neighborKeys) {
        releaseDocumentPageTexture(k);
      }
    };
  }, [
    isSelected,
    isInView,
    blob,
    doc.documentId,
    doc.firstPageAspect,
    doc.pages,
    currentIndex,
    maxAniso,
  ]);

  // Compute conservative 3D swept clearance & hold `fromPageNum` texture during any active flip
  useEffect(() => {
    if (!flipState.animating || !blob) {
      turnControllerRef.current = createPureTurnControllerState('next');
      turnClearanceRef.current = null;
      setTurnDisabledByClearance(false);
      if (flipOverlayKeyRef.current) {
        releaseDocumentPageTexture(flipOverlayKeyRef.current);
        flipOverlayKeyRef.current = null;
      }
      setFlipOverlayTex(null);
      return;
    }

    // Compute clearance ONCE at flip start across notes, photos, other stacks, ropes, and board bounds
    const currentBounds = useBoardStore.getState().bounds;
    const notes = useNotesStore.getState().notes;
    const photos = usePhotosStore.getState().photos;
    const pinnedDocs = useDocumentsStore.getState().pinnedDocs;
    const ropes = useRopesStore.getState().ropes;

    const obstacles: TurnObstacleBox[] = [];
    for (const n of notes) {
      const nd = getNoteDimensions(n.noteSize);
      obstacles.push({
        id: n.id,
        ...getRotatedRectWorldBox(n.x, n.y, nd.width, nd.height, n.rotation),
      });
    }
    for (const ph of photos) {
      const pd = getPhotoDimensions(ph.width, ph.aspect);
      obstacles.push({
        id: ph.id,
        ...getRotatedRectWorldBox(ph.x, ph.y, pd.width, pd.height, ph.rotation),
      });
    }
    for (const d of pinnedDocs) {
      if (d.id === doc.id) continue;
      const dd = getDocumentStackDimensions(d.width, d.firstPageAspect);
      obstacles.push({
        id: d.id,
        ...getRotatedRectWorldBox(d.x, d.y, dd.width, dd.height, d.rotation),
      });
    }

    const snap = buildLiveConnectableSnapshot(notes, photos, pinnedDocs);
    const ropeSegs: TurnRopeSegment[] = [];
    for (const r of ropes) {
      const a = snap.anchorsByKey.get(makeConnectableKey(r.fromKind, r.fromId));
      const b = snap.anchorsByKey.get(makeConnectableKey(r.toKind, r.toId));
      if (!a || !b) continue;
      ropeSegs.push({
        fromId: r.fromId,
        toId: r.toId,
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        maxZ: Math.max(a.z, b.z) + 0.08,
      });
    }

    const clearance = computePageTurnClearance({
      stackId: doc.id,
      x: doc.x,
      y: doc.y,
      stackZ,
      width: dims.width,
      height: dims.height,
      rotation: doc.rotation,
      bounds: currentBounds,
      obstacles,
      ropes: ropeSegs,
    });

    turnClearanceRef.current = clearance;
    if (clearance.mode === 'none') {
      setTurnDisabledByClearance(true);
      finishFlip(doc.id);
      return;
    }
    setTurnDisabledByClearance(false);

    // Prepare fromPageNum texture synchronously from cache first so turn never starts blank
    for (const resTier of [
      DOC_BOARD_CLOSEUP_RES_PX,
      DOC_ULTRA_HIGH_RES_PX,
      DOC_DEFAULT_RES_PX,
      DOC_LOW_RES_PX,
    ]) {
      const k = getDocumentPageTextureKey(
        doc.documentId,
        fromPageNum,
        resTier,
        doc.firstPageAspect
      );
      const cached = acquireCachedDocumentPageTexture(k);
      if (cached) {
        const old = flipOverlayKeyRef.current;
        flipOverlayKeyRef.current = k;
        setFlipOverlayTex(cached);
        if (old && old !== k) releaseDocumentPageTexture(old);
        return;
      }
    }

    const ac = new AbortController();
    void renderAndCacheDocumentPageTexture({
      docId: doc.documentId,
      blob,
      pageNumber: fromPageNum,
      longSidePx: DOC_DEFAULT_RES_PX,
      sheetRatioHW: doc.firstPageAspect,
      priority: 30,
      maxAniso,
      signal: ac.signal,
    }).then((res) => {
      if (ac.signal.aborted || !res) return;
      const old = flipOverlayKeyRef.current;
      flipOverlayKeyRef.current = res.key;
      setFlipOverlayTex(res.texture);
      if (old && old !== res.key) {
        releaseDocumentPageTexture(old);
      }
    });

    return () => {
      ac.abort();
    };
  }, [
    flipState.animating,
    flipState.direction,
    fromPageNum,
    doc.id,
    doc.x,
    doc.y,
    doc.rotation,
    dims.width,
    dims.height,
    stackZ,
    doc.documentId,
    doc.firstPageAspect,
    blob,
    maxAniso,
    finishFlip,
  ]);

  // Cached small textures (badge "2 / 3" & manila title tab — NEVER HTML!)
  const badgeEntry = useMemo(
    () => acquireDocumentBadgeTexture(currentIndex, doc.pages.length),
    [currentIndex, doc.pages.length]
  );
  useEffect(() => {
    return () => {
      if (badgeEntry) releaseDocumentSmallTexture(badgeEntry.key);
    };
  }, [badgeEntry]);

  const tabEntry = useMemo(() => acquireDocumentTitleTabTexture(title), [title]);
  useEffect(() => {
    return () => {
      if (tabEntry) releaseDocumentSmallTexture(tabEntry.key);
    };
  }, [tabEntry]);

  const placeholderTex = useMemo(() => {
    if (blobStatus === 'missing') return getDocumentPlaceholderTexture('missing');
    if (pageError) return getDocumentPlaceholderTexture('error');
    return getDocumentPlaceholderTexture('loading', currentPageNum);
  }, [blobStatus, pageError, currentPageNum]);

  const unitPlane = useMemo(() => getDocUnitPlaneGeometry(), []);
  const turnPlaneGeom = useMemo(() => getDocTurnPlaneGeometry(), []);
  const turnShadowTex = useMemo(() => getDocTurnShadowTexture(), []);
  const outlineGeom = useMemo(() => getDocUnitOutlineGeometry(), []);
  const cornerGeom = useMemo(() => getDocCornerHandleGeometry(), []);
  const clipGeom = useMemo(() => getDocPaperClipGeometry(), []);
  const shadowTex = useMemo(() => getNoteShadowTexture(), []);
  const pinShaftGeom = useMemo(() => getPinShaftGeometry(), []);
  const pinHeadGeom = useMemo(() => getPinHeadGeometry(), []);

  const hitPoint = useMemo(() => new THREE.Vector3(), []);
  const downPosRef = useRef<{ x: number; y: number } | null>(null);
  const edgeLayers = Math.min(5, Math.max(1, doc.pages.length));
  const hitScale = Math.max(1.85, Math.min(3.4, 2.3 / Math.max(0.45, doc.width * 0.35)));

  const openDocumentViewer = () => {
    if (
      useViewerStore.getState().activeViewer !== null ||
      useRopesStore.getState().ropeMode ||
      useBoardStore.getState().draggingHandle !== null ||
      useDocumentsStore.getState().draggingDocumentId !== null ||
      useDocumentsStore.getState().resizingDocumentId !== null
    ) {
      return;
    }
    const docsState = useDocumentsStore.getState();
    docsState.closeDocumentsDialog();
    docsState.openPickerSession(null);
    const project = useCameraStore.getState().projectWorldToScreen;
    const originRect = projectItemScreenRect(
      doc.x,
      doc.y,
      dims.width,
      dims.height,
      project
    );
    docsState.selectDocument(doc.id);
    useViewerStore.getState().openViewer('document', doc.id, originRect);
  };

  const openDocViewerRef = useRef(openDocumentViewer);
  openDocViewerRef.current = openDocumentViewer;

  const clickController = useMemo(
    () =>
      createDocumentClickController({
        onDeselect: () => useDocumentsStore.getState().clearDocumentSelection(),
        onOpenViewer: () => {
          const st = useDocumentsStore.getState();
          if (st.draggingDocumentId === doc.id) {
            st.endDocumentDrag();
          }
          openDocViewerRef.current();
        },
      }),
    []
  );

  useEffect(() => {
    return () => {
      clickController.dispose();
    };
  }, [clickController]);

  const handleBodyPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithDocumentBody({
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
        resizingDocumentId: useDocumentsStore.getState().resizingDocumentId,
        resizingPhotoId: usePhotosStore.getState().resizingPhotoId,
        transformingShapeId: useShapesStore.getState().transformingShapeId,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }

    e.stopPropagation();
    if (isCtrlMultiSelectClick(e)) {
      toggleMultiSelectBoardObject('document', doc.id);
      return;
    }
    clickController.handlePointerDown(isSelected);
    downPosRef.current = { x: e.clientX, y: e.clientY };
    let offsetX = 0;
    let offsetY = 0;
    if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, hitPoint)) {
      offsetX = doc.x - hitPoint.x;
      offsetY = doc.y - hitPoint.y;

      if (
        tryStartBoardGroupDrag({
          kind: 'document',
          id: doc.id,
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
    onStartDrag(doc.id, offsetX, offsetY);
  };

  const handleBodyPointerUp = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (useViewerStore.getState().activeViewer !== null) return;
    const down = downPosRef.current;
    downPosRef.current = null;
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    clickController.handlePointerUp(moved, e.clientX, e.clientY);
  };

  const handleBodyDoubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) return;
    clickController.handleNativeDoubleClick();
  };

  const handleCornerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (useViewerStore.getState().activeViewer !== null) return;
    if (
      !canInteractWithDocumentCornerHandle({
        isSelected,
        draggingBoardHandle: useBoardStore.getState().draggingHandle,
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }
    e.stopPropagation();
    onStartResize(doc.id);
  };

  return (
    <group
      position={[doc.x, doc.y, stackZ]}
      rotation={[0, 0, doc.rotation]}
      name={`pinned-document-${doc.id}`}
    >
      {/* Contact shadow */}
      <mesh
        position={[0.05, -0.06, -0.008]}
        scale={[dims.width * 1.1, dims.height * 1.1, 1]}
        geometry={unitPlane}
        renderOrder={baseRenderOrder}
      >
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.76}
          depthWrite={false}
        />
      </mesh>

      {/* Up to 5 visible layered sheet edges beneath the top page */}
      {Array.from({ length: edgeLayers - 1 }).map((_, idx) => {
        const layerIdx = edgeLayers - 1 - idx;
        return (
          <mesh
            key={layerIdx}
            visible={isInView}
            position={[layerIdx * 0.015, -layerIdx * 0.017, -layerIdx * 0.0028]}
            scale={[dims.width, dims.height, 1]}
            geometry={unitPlane}
            renderOrder={baseRenderOrder + 1}
          >
            <meshStandardMaterial
              color="#ECE7DC"
              roughness={0.86}
              metalness={0.01}
              polygonOffset
              polygonOffsetFactor={layerIdx}
            />
          </mesh>
        );
      })}

      {/* Manila title tab protruding from top edge */}
      {tabEntry && (
        <mesh
          visible={isInView}
          position={[dims.tabOffsetX, dims.tabCenterY, -0.001]}
          scale={[dims.tabWidth, dims.tabHeight, 1]}
          geometry={unitPlane}
          renderOrder={baseRenderOrder + 2}
        >
          <meshStandardMaterial
            map={tabEntry.texture}
            color="#ffffff"
            roughness={0.84}
            metalness={0.02}
          />
        </mesh>
      )}

      {/* Main flat sheet: Next reveals `currentTex`, Prev keeps `flipOverlayTex` (`fromPageNum`) underneath */}
      <mesh
        visible={isInView}
        scale={[dims.width, dims.height, 1]}
        geometry={unitPlane}
        castShadow
        receiveShadow
        renderOrder={baseRenderOrder + 2}
        onPointerDown={handleBodyPointerDown}
        onPointerUp={handleBodyPointerUp}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleBodyDoubleClick}
      >
        <meshStandardMaterial
          map={
            (flipState.animating && flipState.direction === 'prev'
              ? flipOverlayTex ?? currentTex
              : currentTex) ??
            placeholderTex ??
            undefined
          }
          color="#ffffff"
          roughness={0.8}
          metalness={0.01}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Dynamic soft shadow cast by the curling page over the next sheet & board edge */}
      {flipState.animating && !turnDisabledByClearance && (
        <mesh
          ref={turnShadowMeshRef}
          visible={false}
          position={[0, 0, 0.0035]}
          scale={[dims.width, dims.height * 0.35, 1]}
          geometry={unitPlane}
          renderOrder={baseRenderOrder + 3}
          raycast={() => {}}
        >
          <meshBasicMaterial
            ref={turnShadowMatRef}
            map={turnShadowTex ?? undefined}
            color="#000000"
            transparent
            opacity={0}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-2}
            polygonOffsetUnits={-2}
          />
        </mesh>
      )}

      {/* Cylinder-curling turning page mesh (lit double-sided: front page texture, back #FAF7F0 paper) */}
      {flipState.animating && !turnDisabledByClearance && (
        (() => {
          const turningTex =
            (flipState.direction === 'prev' ? currentTex : flipOverlayTex) ??
            placeholderTex ??
            null;
          const hadMap = Boolean(turnMaterial.map);
          if (turnMaterial.map !== turningTex) {
            turnMaterial.map = turningTex;
            if (hadMap !== Boolean(turningTex)) {
              turnMaterial.needsUpdate = true;
            }
          }
          return (
            <mesh
              ref={turnMeshRef}
              visible={isInView}
              position={[0, 0, 0.008]}
              scale={[dims.width, dims.height, 1]}
              geometry={turnPlaneGeom}
              renderOrder={baseRenderOrder + 6}
              raycast={() => {}}
            >
              <primitive object={turnMaterial} attach="material" />
            </mesh>
          );
        })()
      )}

      {/* Cached "k / N" page counter texture badge (bottom-right of sheet, never HTML) */}
      {badgeEntry && (
        <mesh
          visible={isInView}
          position={[dims.width / 2 - 0.34, -dims.height / 2 + 0.16, 0.012]}
          scale={[0.46, 0.17, 1]}
          geometry={unitPlane}
          renderOrder={baseRenderOrder + 3}
        >
          <meshBasicMaterial map={badgeEntry.texture} toneMapped={false} />
        </mesh>
      )}

      {/* Metallic paper clip at top-left corner */}
      <mesh
        visible={isInView}
        geometry={clipGeom}
        position={[-dims.width / 2 + 0.24, dims.height / 2 - 0.16, 0.022]}
        rotation={[0, 0, 0.38]}
        scale={[1.4, 2.2, 1]}
        renderOrder={baseRenderOrder + 4}
      >
        <meshStandardMaterial color="#B5BDC2" roughness={0.22} metalness={0.9} />
      </mesh>

      {/* Push-pin at top center (rope anchor remains fixed here across page flips) */}
      <group position={[0, dims.height / 2 - 0.16, 0.015]}>
        <mesh geometry={pinShaftGeom} position={[0, 0, 0.025]} castShadow>
          <meshStandardMaterial color="#9BA3A8" roughness={0.28} metalness={0.88} />
        </mesh>
        <mesh geometry={pinHeadGeom} position={[0, 0, 0.068]} castShadow>
          <meshStandardMaterial color="#8E2F25" roughness={0.35} metalness={0.18} />
        </mesh>
      </group>

      {/* Selected / multi-selected / hovered brass outline, 4 >=24px corner handles & action pill (suspended while viewer is open) */}
      {(hasSelectionOutline || isLayerHovered) && !isViewerOpen && (
        <lineSegments
          scale={[dims.width + 0.06, dims.height + 0.06, 1]}
          geometry={outlineGeom}
          position={[0, 0, 0.014]}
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

          {CORNERS.map((c) => {
            const cornerX = c.sx * (dims.width / 2);
            const cornerY = c.sy * (dims.height / 2);
            return (
              <group key={c.id} position={[cornerX, cornerY, 0.022]}>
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
                <mesh
                  geometry={cornerGeom}
                  scale={[hitScale, hitScale, 1]}
                  renderOrder={baseRenderOrder + 7}
                  onPointerDown={handleCornerDown}
                  onPointerEnter={() => {
                    document.body.style.cursor = c.cursor;
                  }}
                  onPointerLeave={() => {
                    if (!useDocumentsStore.getState().resizingDocumentId) {
                      document.body.style.cursor = '';
                    }
                  }}
                >
                  <meshBasicMaterial transparent opacity={0} depthWrite={false} />
                </mesh>
              </group>
            );
          })}

          {!isAnyDialogOpen && (
            <Html
              position={[dims.width / 2 - 0.08, dims.height / 2 + 0.24, 0.08]}
              center
              zIndexRange={FLOATING_TOOLBAR_Z_INDEX_RANGE}
              style={{ pointerEvents: 'auto' }}
            >
              <div
                data-beboard-item-toolbar="true"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="flex w-max max-w-[calc(100vw-16px)] flex-wrap items-center justify-center gap-1 rounded-[3px] border border-[var(--hud-ink)] bg-[var(--hud-paper)] px-1.5 py-1 shadow-[0_3px_10px_rgba(0,0,0,0.45)]"
              >
              <button
                type="button"
                disabled={flipState.animating || currentIndex === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  flipPrev(doc.id, doc.pages.length);
                }}
                title={`Previous page ([) — ${title}`}
                aria-label={`Previous page for ${title}`}
                className="flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              <span className="min-w-[2.4rem] text-center font-hud-data text-xs font-bold text-[var(--hud-ink)]">
                {currentIndex + 1} / {doc.pages.length}
              </span>

              <button
                type="button"
                disabled={flipState.animating || currentIndex >= doc.pages.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  flipNext(doc.id, doc.pages.length);
                }}
                title={`Next page (]) — ${title}`}
                aria-label={`Next page for ${title}`}
                className="flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)] disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openDocumentViewer();
                }}
                title={`View document (Enter) — ${title}`}
                aria-label={`View ${title} (Enter)`}
                className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
              >
                <Eye className="h-3 w-3" />
                <span>View</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditPages(doc.id);
                }}
                title={`Choose pages — ${title}`}
                aria-label={`Edit pinned pages for ${title}`}
                className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
              >
                <Layers className="h-3 w-3" />
                <span>Pages</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  zoomToNote(
                    doc.x,
                    doc.y,
                    dims.width,
                    dims.height,
                    doc.rotation,
                    0.7
                  );
                }}
                title={`Zoom to document (Z) — ${title}`}
                aria-label={`Zoom to ${title} (Z)`}
                className="flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDuplicate(doc.id);
                }}
                title={`Duplicate stack — ${title}`}
                aria-label={`Duplicate ${title}`}
                className="flex items-center justify-center rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-1 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]"
              >
                <Copy className="h-3 w-3" />
              </button>

              <LayerOrderButtons kind="document" id={doc.id} />

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestDelete(doc.id);
                }}
                title={`Remove stack (Delete) — ${title}`}
                aria-label={`Delete stack ${title}`}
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
