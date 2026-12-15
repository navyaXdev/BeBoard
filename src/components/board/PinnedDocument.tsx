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
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import {
  DEFAULT_STACK_FLIP_STATE,
  FLIP_ANIMATION_DURATION_MS,
  useDocumentFlipStore,
} from '../../store/useDocumentFlipStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { projectItemScreenRect } from '../../utils/viewerMath';
import { DOC_BOARD_MARGIN, type PinnedDocument as PinnedDocumentType } from '../../types/document';
import { BOARD_FRONT_Z } from '../../types/note';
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
  acquireCachedDocumentPageTexture,
  acquireDocumentBadgeTexture,
  acquireDocumentTitleTabTexture,
  computeProjectedDocumentPhysicalPx,
  getDocCornerHandleGeometry,
  getDocPaperClipGeometry,
  getDocUnitOutlineGeometry,
  getDocUnitPlaneGeometry,
  getDocumentPageTextureKey,
  getDocumentPlaceholderTexture,
  getDocumentTextureCacheMemoryBytes,
  releaseDocumentPageTexture,
  releaseDocumentSmallTexture,
  renderAndCacheDocumentPageTexture,
  selectBoardDocumentLodTier,
} from '../../utils/documentTextures';
import {
  canInteractWithDocumentBody,
  canInteractWithDocumentCornerHandle,
} from '../../utils/inputPriority';
import {
  getNoteShadowTexture,
  getPinHeadGeometry,
  getPinShaftGeometry,
} from '../../utils/noteTextures';

interface PinnedDocumentProps {
  doc: PinnedDocumentType;
  title: string;
  stackRank: number;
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
  isSelected,
  onStartDrag,
  onStartResize,
  onEditPages,
  onDuplicate,
  onRequestDelete,
}: PinnedDocumentProps) {
  const gl = useThree((s) => s.gl);
  const raycaster = useThree((s) => s.raycaster);
  const size = useThree((s) => s.size);
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const zoomToNote = useCameraStore((s) => s.zoomToNote);
  const markBlobMissing = useDocumentsStore((s) => s.markBlobMissing);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);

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

  // Turning page mesh ref updated cleanly without React re-renders during flip
  const turnMeshRef = useRef<THREE.Mesh>(null);
  const turnMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const stackZ = BOARD_FRONT_Z + 0.018 + stackRank * 0.0025;
  const baseRenderOrder = 10 + stackRank * 2;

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

    // Imperative 580ms lifted peel-and-slide flip animation (zero clipping, zero stuck states)
    if (flipState.animating && turnMeshRef.current && turnMatRef.current) {
      const elapsed = performance.now() - flipState.startedAt;
      const rawT = Math.min(1, Math.max(0, elapsed / FLIP_ANIMATION_DURATION_MS));
      const eased = 1 - Math.pow(1 - rawT, 3); // easeOutCubic

      const currentBounds = useBoardStore.getState().bounds;
      const availableTop = Math.max(
        0.1,
        currentBounds.top - DOC_BOARD_MARGIN - (doc.y + dims.height / 2)
      );
      const maxSlideDist = Math.min(dims.height * 0.35, 1.1, availableTop);

      if (flipState.direction === 'next') {
        // Turning sheet lifts smoothly forward in +Z, tilts outward away from stack, and fades cleanly out
        turnMeshRef.current.position.set(
          0,
          eased * maxSlideDist,
          0.045 + eased * 0.085
        );
        turnMeshRef.current.rotation.set(-0.24 * Math.sin(eased * Math.PI), 0, 0);
        turnMatRef.current.opacity = Math.max(0, 1 - Math.pow(eased, 1.35));
      } else {
        // Prev reverses: incoming previous page glides gently down onto stack from front-lifted pose
        const inv = 1 - eased;
        turnMeshRef.current.position.set(
          0,
          inv * maxSlideDist,
          0.045 + inv * 0.085
        );
        turnMeshRef.current.rotation.set(-0.24 * Math.sin(inv * Math.PI), 0, 0);
        turnMatRef.current.opacity = Math.min(1, Math.pow(eased, 0.85));
      }

      if (rawT >= 1) {
        finishFlip(doc.id);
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

  // Reset flip safely if component unmounts mid-flip
  useEffect(() => {
    return () => {
      finishFlip(doc.id);
    };
  }, [doc.id, finishFlip]);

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

  // Overlay texture for the turning page when flipping
  useEffect(() => {
    if (!flipState.animating || !blob) {
      if (flipOverlayKeyRef.current) {
        releaseDocumentPageTexture(flipOverlayKeyRef.current);
        flipOverlayKeyRef.current = null;
      }
      setFlipOverlayTex(null);
      return;
    }

    const turningPage = flipState.direction === 'next' ? fromPageNum : currentPageNum;
    const ac = new AbortController();
    void renderAndCacheDocumentPageTexture({
      docId: doc.documentId,
      blob,
      pageNumber: turningPage,
      longSidePx: DOC_LOW_RES_PX,
      sheetRatioHW: doc.firstPageAspect,
      priority: 28,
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
    currentPageNum,
    doc.documentId,
    doc.firstPageAspect,
    blob,
    maxAniso,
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
        ropeMode: useRopesStore.getState().ropeMode,
      })
    ) {
      return;
    }

    e.stopPropagation();
    clickController.handlePointerDown(isSelected);
    downPosRef.current = { x: e.clientX, y: e.clientY };
    let offsetX = 0;
    let offsetY = 0;
    if (raycaster.ray.intersectPlane(BOARD_FRONT_PLANE, hitPoint)) {
      offsetX = doc.x - hitPoint.x;
      offsetY = doc.y - hitPoint.y;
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
            renderOrder={baseRenderOrder}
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
          renderOrder={baseRenderOrder + 1}
        >
          <meshStandardMaterial
            map={tabEntry.texture}
            color="#ffffff"
            roughness={0.84}
            metalness={0.02}
          />
        </mesh>
      )}

      {/* Main current document page sheet */}
      <mesh
        visible={isInView}
        scale={[dims.width, dims.height, 1]}
        geometry={unitPlane}
        castShadow
        receiveShadow
        renderOrder={baseRenderOrder + 1}
        onPointerDown={handleBodyPointerDown}
        onPointerUp={handleBodyPointerUp}
        onDoubleClick={handleBodyDoubleClick}
      >
        <meshStandardMaterial
          map={currentTex ?? placeholderTex ?? undefined}
          color="#ffffff"
          roughness={0.8}
          metalness={0.01}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Lifted peel-and-slide turning page overlay during flip (unpickable, zero z-flicker) */}
      {flipState.animating && (
        <mesh
          ref={turnMeshRef}
          visible={isInView}
          position={[0, 0, 0.045]}
          scale={[dims.width, dims.height, 1]}
          geometry={unitPlane}
          renderOrder={baseRenderOrder + 5}
          raycast={() => {}}
        >
          <meshStandardMaterial
            ref={turnMatRef}
            map={flipOverlayTex ?? placeholderTex ?? undefined}
            color="#ffffff"
            transparent
            opacity={1}
            depthWrite={false}
            roughness={0.78}
            polygonOffset
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
          />
        </mesh>
      )}

      {/* Cached "k / N" page counter texture badge (bottom-right of sheet, never HTML) */}
      {badgeEntry && (
        <mesh
          visible={isInView}
          position={[dims.width / 2 - 0.34, -dims.height / 2 + 0.16, 0.012]}
          scale={[0.46, 0.17, 1]}
          geometry={unitPlane}
          renderOrder={baseRenderOrder + 2}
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
        renderOrder={baseRenderOrder + 3}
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

      {/* Selected brass outline, 4 >=24px corner handles & action pill (suspended while viewer is open) */}
      {isSelected && !isViewerOpen && (
        <>
          <lineSegments
            scale={[dims.width + 0.06, dims.height + 0.06, 1]}
            geometry={outlineGeom}
            position={[0, 0, 0.014]}
            renderOrder={baseRenderOrder + 3}
          >
            <lineBasicMaterial color="#C9A46A" />
          </lineSegments>

          {CORNERS.map((c) => {
            const cornerX = c.sx * (dims.width / 2);
            const cornerY = c.sy * (dims.height / 2);
            return (
              <group key={c.id} position={[cornerX, cornerY, 0.022]}>
                <mesh
                  geometry={cornerGeom}
                  scale={[0.72, 0.72, 1]}
                  renderOrder={baseRenderOrder + 4}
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
                  renderOrder={baseRenderOrder + 6}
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

          <Html
            position={[dims.width / 2 - 0.08, dims.height / 2 + 0.24, 0.08]}
            center
            style={{ pointerEvents: 'auto' }}
          >
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              className="flex items-center gap-1 rounded-[3px] border border-[#2B2118] bg-[#D8C49A] px-1.5 py-1 shadow-[0_3px_10px_rgba(0,0,0,0.45)]"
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
                className="flex items-center justify-center rounded-[2px] border border-[#2B2118] bg-[#EADBB8] p-1 text-[#2B2118] hover:bg-[#F3E7C8] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              <span className="min-w-[2.4rem] text-center font-hud-data text-xs font-bold text-[#2B2118]">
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
                className="flex items-center justify-center rounded-[2px] border border-[#2B2118] bg-[#EADBB8] p-1 text-[#2B2118] hover:bg-[#F3E7C8] disabled:opacity-40"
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
                className="flex items-center gap-1 rounded-[2px] border border-[#2B2118] bg-[#EADBB8] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[#2B2118] hover:bg-[#F3E7C8]"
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
                className="flex items-center gap-1 rounded-[2px] border border-[#2B2118] bg-[#EADBB8] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[#2B2118] hover:bg-[#F3E7C8]"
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
                className="flex items-center justify-center rounded-[2px] border border-[#2B2118] bg-[#EADBB8] p-1 text-[#2B2118] hover:bg-[#F3E7C8]"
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
                className="flex items-center justify-center rounded-[2px] border border-[#2B2118] bg-[#EADBB8] p-1 text-[#2B2118] hover:bg-[#F3E7C8]"
              >
                <Copy className="h-3 w-3" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestDelete(doc.id);
                }}
                title={`Remove stack (Delete) — ${title}`}
                aria-label={`Delete stack ${title}`}
                className="flex items-center justify-center rounded-[2px] border border-[#8E2F25]/60 bg-[#EADBB8] p-1 text-[#8E2F25] hover:bg-[#F3E7C8]"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </Html>
        </>
      )}
    </group>
  );
}
