import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { useDocumentFlipStore } from '../../store/useDocumentFlipStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useViewerStore } from '../../store/useViewerStore';
import { defaultDocumentStorage } from '../../utils/documentStorage';
import {
  type PeelDirection,
  computeFoldGeometry,
  easeOutQuart,
  renderPeelFrame,
  shouldCompletePeelRelease,
} from '../../utils/pagePeel';
import {
  type PdfPageDimensionsPt,
  enqueuePdfPageRender,
  inspectPdfPageDimensions,
  isRenderCancelledError,
} from '../../utils/pdfLoader';
import {
  clampDocPan,
  clampDocumentPageIndex,
  computeDocClipAndPanBounds,
  computeDocPageFitMetrics,
  computeDocViewerRenderCap,
  computeDocZoomAtPointer,
  computeDocumentViewerRenderSide,
  getResidentPageIndices,
} from '../../utils/viewerMath';
import { ViewerModal } from './ViewerModal';

const PEEL_ANIM_MS = 680;
const HI_RES_DEBOUNCE_MS = 250;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function freeCanvasBuffer(c: HTMLCanvasElement | null | undefined): void {
  if (!c) return;
  c.width = 0;
  c.height = 0;
}

export function DocumentViewer() {
  const activeViewer = useViewerStore((s) => s.activeViewer);
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const files = useDocumentsStore((s) => s.files);

  const stack =
    activeViewer?.kind === 'document'
      ? pinnedDocs.find((d) => d.id === activeViewer.id) ?? null
      : null;
  const docFile = stack ? files.find((f) => f.id === stack.documentId) ?? null : null;

  const initialPageIdx = stack
    ? clampDocumentPageIndex(
        useDocumentFlipStore.getState().byStackId[stack.id]?.pageIndex ?? 0,
        stack.pages.length
      )
    : 0;

  const [currentIndex, setCurrentIndex] = useState(initialPageIdx);
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;

  const [blob, setBlob] = useState<Blob | null>(null);
  const [blobMissing, setBlobMissing] = useState(false);

  // True PDF.js zoom state: `isFit = true` uses fitPdfScale; `pdfZoom = 1` equals PDF.js scale=1 (1pt = 1 CSS px)
  const [isFit, setIsFit] = useState(true);
  const [pdfZoom, setPdfZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const [viewportW, setViewportW] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200
  );
  const [contentSpace, setContentSpace] = useState(() => ({
    width: typeof window !== 'undefined' ? Math.max(200, window.innerWidth - 36) : 1164,
    height: typeof window !== 'undefined' ? Math.max(200, window.innerHeight - 120) : 680,
  }));

  useEffect(() => {
    const onResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleContentSpaceChange = useCallback(
    (space: { width: number; height: number }) => {
      setContentSpace((prev) =>
        prev.width === space.width && prev.height === space.height ? prev : space
      );
    },
    []
  );

  // Sync viewed index back to the board stack cleanly on close/unmount (instant, no save)
  useEffect(() => {
    if (!stack) return;
    const sid = stack.id;
    return () => {
      useDocumentFlipStore
        .getState()
        .setPageIndexImmediate?.(sid, currentIndexRef.current);
    };
  }, [stack?.id]);

  // Per-page natural PDF dimensions at scale=1 (supports mixed aspect ratios seamlessly)
  const pageDimsMapRef = useRef<Map<number, PdfPageDimensionsPt>>(new Map());
  const fitCanvasMapRef = useRef<
    Map<number, { longSidePx: number; canvas: HTMLCanvasElement }>
  >(new Map());
  const failedPagesRef = useRef<Set<number>>(new Set());
  const hiResCanvasRef = useRef<{
    key: string;
    pageIdx: number;
    canvas: HTMLCanvasElement;
  } | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  // Load original PDF blob from "beboard-documents" and reset caches per document
  useEffect(() => {
    if (!stack) return;
    let active = true;
    pageDimsMapRef.current.clear();
    failedPagesRef.current.clear();
    for (const entry of fitCanvasMapRef.current.values()) {
      freeCanvasBuffer(entry.canvas);
    }
    fitCanvasMapRef.current.clear();
    freeCanvasBuffer(hiResCanvasRef.current?.canvas);
    hiResCanvasRef.current = null;

    setBlobMissing(false);
    setBlob(null);
    defaultDocumentStorage
      .load(stack.documentId)
      .then((loaded) => {
        if (!active) return;
        if (!loaded) {
          setBlobMissing(true);
        } else {
          setBlob(loaded);
        }
      })
      .catch(() => {
        if (active) setBlobMissing(true);
      });
    return () => {
      active = false;
    };
  }, [stack?.documentId]);

  useEffect(() => {
    return () => {
      for (const entry of fitCanvasMapRef.current.values()) {
        freeCanvasBuffer(entry.canvas);
      }
      fitCanvasMapRef.current.clear();
      freeCanvasBuffer(hiResCanvasRef.current?.canvas);
      hiResCanvasRef.current = null;
      pageDimsMapRef.current.clear();
    };
  }, [stack?.id]);

  const fallbackAspect = stack?.firstPageAspect ?? 1.414;
  const fallbackPtW = fallbackAspect >= 1 ? 612 : Math.round(612 / fallbackAspect);
  const fallbackPtH = fallbackAspect >= 1 ? Math.round(612 * fallbackAspect) : 612;
  const activePageDims: PdfPageDimensionsPt = pageDimsMapRef.current.get(currentIndex) ?? {
    ptWidth: fallbackPtW,
    ptHeight: fallbackPtH,
    aspectHW: fallbackAspect,
  };

  const fitMetrics = computeDocPageFitMetrics(
    activePageDims.ptWidth,
    activePageDims.ptHeight,
    contentSpace.width,
    contentSpace.height
  );

  const effectivePdfZoom = isFit
    ? fitMetrics.fitPdfScale
    : Math.max(fitMetrics.minPdfZoom, Math.min(fitMetrics.maxPdfZoom, pdfZoom));

  const cssW = Math.max(1, Math.round(activePageDims.ptWidth * effectivePdfZoom));
  const cssH = Math.max(1, Math.round(activePageDims.ptHeight * effectivePdfZoom));
  const { clipW, clipH } = computeDocClipAndPanBounds(
    cssW,
    cssH,
    contentSpace.width,
    contentSpace.height
  );

  const isPanOrOverflowZoomed =
    !isFit &&
    (cssW > fitMetrics.fitWidth + 4 ||
      cssH > fitMetrics.fitHeight + 4 ||
      cssW > clipW + 1 ||
      cssH > clipH + 1);
  const isAtMinZoom = isFit || effectivePdfZoom <= fitMetrics.minPdfZoom + 0.005;
  const isAtMaxZoom = !isFit && effectivePdfZoom >= fitMetrics.maxPdfZoom - 0.005;

  const dpr = Math.min(
    2,
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  );
  const deviceMemory =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory
      : undefined;

  // Keep pan clamped cleanly if viewport or active page dimensions change
  useEffect(() => {
    setPan((prev) => {
      if (isFit) return prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 };
      const next = clampDocPan(
        prev.x,
        prev.y,
        cssW,
        cssH,
        contentSpace.width,
        contentSpace.height
      );
      return next.x === prev.x && next.y === prev.y ? prev : next;
    });
  }, [isFit, cssW, cssH, contentSpace.width, contentSpace.height]);

  // Clear previous page's high-res canvas immediately when turning pages
  useEffect(() => {
    if (hiResCanvasRef.current && hiResCanvasRef.current.pageIdx !== currentIndex) {
      freeCanvasBuffer(hiResCanvasRef.current.canvas);
      hiResCanvasRef.current = null;
      setRenderTick((t) => t + 1);
    }
  }, [currentIndex]);

  // Inspect page dimensions & render strictly current, prev, next at Fit size (<= 2M px each)
  useEffect(() => {
    if (!stack || !blob) return;
    const residentIndices = getResidentPageIndices(currentIndex, stack.pages.length);
    const keepSet = new Set(residentIndices);

    for (const [idx, entry] of Array.from(fitCanvasMapRef.current.entries())) {
      if (!keepSet.has(idx)) {
        freeCanvasBuffer(entry.canvas);
        fitCanvasMapRef.current.delete(idx);
      }
    }

    const ac = new AbortController();

    for (const idx of residentIndices) {
      const pageNum = stack.pages[idx];
      void (async () => {
        if (ac.signal.aborted) return;

        let dims = pageDimsMapRef.current.get(idx);
        if (!dims) {
          try {
            dims = await inspectPdfPageDimensions(stack.documentId, blob, pageNum);
            if (ac.signal.aborted) return;
            pageDimsMapRef.current.set(idx, dims);
            setRenderTick((t) => t + 1);
          } catch {
            // Fall back cleanly if metadata inspect fails; render step reports true errors
            dims = {
              ptWidth: fallbackPtW,
              ptHeight: fallbackPtH,
              aspectHW: fallbackAspect,
            };
          }
        }

        const pageFit = computeDocPageFitMetrics(
          dims.ptWidth,
          dims.ptHeight,
          contentSpace.width,
          contentSpace.height
        );
        const fitLongSide = computeDocumentViewerRenderSide(
          pageFit.fitWidth,
          pageFit.fitHeight,
          1,
          dpr,
          viewportW,
          deviceMemory,
          false
        );

        const cached = fitCanvasMapRef.current.get(idx);
        if (cached && cached.longSidePx >= fitLongSide * 0.85) return;
        if (failedPagesRef.current.has(idx)) return;

        try {
          const canvas = await enqueuePdfPageRender({
            docId: stack.documentId,
            blob,
            pageNumber: pageNum,
            targetLongSidePx: fitLongSide,
            priority: idx === currentIndex ? 85 : 65,
            signal: ac.signal,
          });
          if (ac.signal.aborted) {
            freeCanvasBuffer(canvas);
            return;
          }
          const prevEntry = fitCanvasMapRef.current.get(idx);
          if (prevEntry && prevEntry.canvas !== canvas) {
            freeCanvasBuffer(prevEntry.canvas);
          }
          fitCanvasMapRef.current.set(idx, { longSidePx: fitLongSide, canvas });
          setRenderTick((t) => t + 1);
        } catch (err) {
          if (!ac.signal.aborted && !isRenderCancelledError(err)) {
            failedPagesRef.current.add(idx);
            setRenderTick((t) => t + 1);
          }
        }
      })();
    }

    return () => ac.abort();
  }, [
    stack,
    blob,
    currentIndex,
    contentSpace.width,
    contentSpace.height,
    dpr,
    viewportW,
    deviceMemory,
    fallbackPtW,
    fallbackPtH,
    fallbackAspect,
  ]);

  // Debounced high-res render ONLY for current page when zoomed past Fit box resolution
  useEffect(() => {
    if (!stack || !blob || !isPanOrOverflowZoomed) {
      if (hiResCanvasRef.current) {
        freeCanvasBuffer(hiResCanvasRef.current.canvas);
        hiResCanvasRef.current = null;
        setRenderTick((t) => t + 1);
      }
      return;
    }

    const cap = computeDocViewerRenderCap(viewportW, deviceMemory);
    const hiSide = computeDocumentViewerRenderSide(
      cssW,
      cssH,
      1,
      dpr,
      viewportW,
      deviceMemory,
      true
    );
    const targetKey = `${stack.documentId}::${currentIndex}::${hiSide}`;
    if (hiResCanvasRef.current?.key === targetKey) {
      return;
    }

    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      const pNum = stack.pages[currentIndex];
      void enqueuePdfPageRender({
        docId: stack.documentId,
        blob,
        pageNumber: pNum,
        targetLongSidePx: hiSide,
        maxCanvasSidePx: cap.maxLongSide,
        maxCanvasAreaPx: cap.maxArea,
        priority: 95,
        signal: ac.signal,
      })
        .then((canvas) => {
          if (ac.signal.aborted) {
            freeCanvasBuffer(canvas);
            return;
          }
          if (hiResCanvasRef.current) {
            freeCanvasBuffer(hiResCanvasRef.current.canvas);
          }
          hiResCanvasRef.current = { key: targetKey, pageIdx: currentIndex, canvas };
          setRenderTick((t) => t + 1);
        })
        .catch(() => {
          // Cancelled or failed silently falls back to already-rendered Fit preview
        });
    }, HI_RES_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [
    stack,
    blob,
    isPanOrOverflowZoomed,
    currentIndex,
    cssW,
    cssH,
    dpr,
    viewportW,
    deviceMemory,
  ]);

  // Peel animation & pointer-drag controller (zero idle RAF!)
  const stageRef = useRef<HTMLDivElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);

  const peelStateRef = useRef<{
    active: boolean;
    dragging: boolean;
    direction: PeelDirection;
    targetIndex: number;
    progress: number;
    dragYRatio: number;
    settleTarget: 0 | 1 | null;
    settleStartProgress: number;
    settleStartTime: number;
  }>({
    active: false,
    dragging: false,
    direction: 'next',
    targetIndex: 0,
    progress: 0,
    dragYRatio: 0.75,
    settleTarget: null,
    settleStartProgress: 0,
    settleStartTime: 0,
  });

  const stopRaf = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  useEffect(() => stopRaf, []);

  const drawStaticOrPeelFrame = useCallback(() => {
    const canvas = displayCanvasRef.current;
    if (!canvas || !stack) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const peel = peelStateRef.current;
    if (peel.active) {
      const w = fitMetrics.fitWidth;
      const h = fitMetrics.fitHeight;
      const targetPxW = Math.max(1, Math.round(w * dpr));
      const targetPxH = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== targetPxW || canvas.height !== targetPxH) {
        canvas.width = targetPxW;
        canvas.height = targetPxH;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const curFit = fitCanvasMapRef.current.get(currentIndex)?.canvas ?? null;
      const tgtFit = fitCanvasMapRef.current.get(peel.targetIndex)?.canvas ?? null;
      const topSource = peel.direction === 'next' ? curFit : tgtFit;
      const underSource = peel.direction === 'next' ? tgtFit : curFit;

      const fold = computeFoldGeometry(
        w,
        h,
        peel.progress,
        peel.dragYRatio,
        peel.direction
      );
      renderPeelFrame({
        ctx,
        displayW: w,
        displayH: h,
        topSource,
        underSource,
        fold,
      });
      ctx.restore();
      return;
    }

    // Static page: preserve FULL native resolution of hi-res canvas (NEVER downsample to Fit!)
    const hi =
      isPanOrOverflowZoomed && hiResCanvasRef.current?.pageIdx === currentIndex
        ? hiResCanvasRef.current.canvas
        : null;
    const src = hi ?? fitCanvasMapRef.current.get(currentIndex)?.canvas ?? null;

    if (src && src.width > 0 && src.height > 0) {
      if (canvas.width !== src.width || canvas.height !== src.height) {
        canvas.width = src.width;
        canvas.height = src.height;
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
      ctx.restore();
      return;
    }

    const fallbackW = Math.max(1, Math.round(cssW * dpr));
    const fallbackH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== fallbackW || canvas.height !== fallbackH) {
      canvas.width = fallbackW;
      canvas.height = fallbackH;
    }
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.fillStyle =
      blobMissing || failedPagesRef.current.has(currentIndex) ? '#8E2F25' : '#5B4735';
    ctx.font = '700 18px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      blobMissing
        ? 'Document missing'
        : failedPagesRef.current.has(currentIndex)
          ? 'Cannot render this page'
          : `Rendering page ${stack.pages[currentIndex]}...`,
      cssW / 2,
      cssH / 2
    );
    ctx.restore();
  }, [
    stack,
    currentIndex,
    isPanOrOverflowZoomed,
    dpr,
    cssW,
    cssH,
    fitMetrics.fitWidth,
    fitMetrics.fitHeight,
    blobMissing,
  ]);

  // Redraw cleanly whenever canvas cache, page index, dimensions, or zoom change
  useEffect(() => {
    drawStaticOrPeelFrame();
  }, [drawStaticOrPeelFrame, renderTick]);

  const runSettleAnimation = useCallback(
    (target: 0 | 1) => {
      stopRaf();
      const peel = peelStateRef.current;
      peel.dragging = false;
      peel.settleTarget = target;
      peel.settleStartProgress = peel.progress;
      peel.settleStartTime = performance.now();

      const step = (now: number) => {
        const p = peelStateRef.current;
        if (!p.active || p.dragging || p.settleTarget === null) {
          stopRaf();
          return;
        }
        const elapsed = now - p.settleStartTime;
        const t = Math.min(1, elapsed / PEEL_ANIM_MS);
        const eased = easeOutQuart(t);
        p.progress =
          p.settleStartProgress + (p.settleTarget - p.settleStartProgress) * eased;

        drawStaticOrPeelFrame();

        if (t >= 1) {
          const completedToTarget = p.settleTarget === 1;
          const nextIdx = p.targetIndex;
          p.active = false;
          p.settleTarget = null;
          p.progress = 0;
          stopRaf();
          if (completedToTarget) {
            setCurrentIndex(nextIdx);
          } else {
            drawStaticOrPeelFrame();
          }
          return;
        }

        rafRef.current = window.requestAnimationFrame(step);
      };

      rafRef.current = window.requestAnimationFrame(step);
    },
    [drawStaticOrPeelFrame]
  );

  const goToPage = useCallback(
    (nextIndex: number) => {
      if (!stack) return;
      const clamped = clampDocumentPageIndex(nextIndex, stack.pages.length);
      if (clamped === currentIndexRef.current && !peelStateRef.current.active) return;

      // Reset cleanly to Fit for the page transition
      if (!isFit) {
        setIsFit(true);
        setPan({ x: 0, y: 0 });
      }

      if (prefersReducedMotion()) {
        stopRaf();
        peelStateRef.current.active = false;
        setCurrentIndex(clamped);
        return;
      }

      const direction: PeelDirection =
        clamped > currentIndexRef.current ? 'next' : 'prev';
      const peel = peelStateRef.current;
      peel.active = true;
      peel.dragging = false;
      peel.direction = direction;
      peel.targetIndex = clamped;
      peel.progress = 0.02;
      peel.dragYRatio = 0.78;
      runSettleAnimation(1);
    },
    [stack, isFit, runSettleAnimation]
  );

  const applyPdfZoom = useCallback(
    (nextZoomRaw: number, offX = 0, offY = 0) => {
      const clampedZoom = Math.max(
        fitMetrics.minPdfZoom,
        Math.min(fitMetrics.maxPdfZoom, nextZoomRaw)
      );
      if (clampedZoom <= fitMetrics.fitPdfScale + 0.004 && fitMetrics.fitPdfScale <= 1) {
        setIsFit(true);
        setPdfZoom(fitMetrics.fitPdfScale);
        setPan({ x: 0, y: 0 });
        return;
      }

      const res = computeDocZoomAtPointer({
        oldPdfZoom: effectivePdfZoom,
        newPdfZoom: clampedZoom,
        panX: pan.x,
        panY: pan.y,
        pointerOffsetFromCenterX: offX,
        pointerOffsetFromCenterY: offY,
        ptWidth: activePageDims.ptWidth,
        ptHeight: activePageDims.ptHeight,
        availW: contentSpace.width,
        availH: contentSpace.height,
      });

      setIsFit(false);
      setPdfZoom(res.pdfZoom);
      setPan({ x: res.panX, y: res.panY });
    },
    [
      fitMetrics.minPdfZoom,
      fitMetrics.maxPdfZoom,
      fitMetrics.fitPdfScale,
      effectivePdfZoom,
      pan.x,
      pan.y,
      activePageDims.ptWidth,
      activePageDims.ptHeight,
      contentSpace.width,
      contentSpace.height,
    ]
  );

  // Non-passive wheel zoom anchored around pointer
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !stack) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      applyPdfZoom(
        effectivePdfZoom * (e.deltaY < 0 ? 1.15 : 0.87),
        e.clientX - (rect.left + rect.width / 2),
        e.clientY - (rect.top + rect.height / 2)
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [stack, effectivePdfZoom, applyPdfZoom]);

  // Keyboard navigation + zoom inside DocumentViewer (never reaches board!)
  useEffect(() => {
    if (!stack) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key;
      if (key === 'ArrowRight' && isFit) {
        e.preventDefault();
        e.stopPropagation();
        goToPage(currentIndexRef.current + 1);
      } else if (key === 'ArrowLeft' && isFit) {
        e.preventDefault();
        e.stopPropagation();
        goToPage(currentIndexRef.current - 1);
      } else if (key === 'PageDown') {
        e.preventDefault();
        e.stopPropagation();
        goToPage(currentIndexRef.current + 1);
      } else if (key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        goToPage(currentIndexRef.current - 1);
      } else if (key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        goToPage(0);
      } else if (key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        goToPage(stack.pages.length - 1);
      } else if (key === '+' || key === '=') {
        e.preventDefault();
        e.stopPropagation();
        applyPdfZoom(effectivePdfZoom * 1.25);
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        e.stopPropagation();
        applyPdfZoom(effectivePdfZoom * 0.8);
      } else if (key === '0') {
        e.preventDefault();
        e.stopPropagation();
        setIsFit(true);
        setPan({ x: 0, y: 0 });
      } else if (
        !isFit &&
        (key === 'ArrowLeft' ||
          key === 'ArrowRight' ||
          key === 'ArrowUp' ||
          key === 'ArrowDown')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 90 : 40;
        const dx = key === 'ArrowLeft' ? step : key === 'ArrowRight' ? -step : 0;
        const dy = key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0;
        setPan((prev) =>
          clampDocPan(
            prev.x + dx,
            prev.y + dy,
            cssW,
            cssH,
            contentSpace.width,
            contentSpace.height
          )
        );
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    stack,
    isFit,
    effectivePdfZoom,
    goToPage,
    applyPdfZoom,
    cssW,
    cssH,
    contentSpace.width,
    contentSpace.height,
  ]);

  // Pointer corner/edge drag-to-turn (at Fit) + pan/pinch (when zoomed)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(
    null
  );

  if (!stack) return null;

  const title = docFile?.title ?? 'Document';
  const zoomPercentLabel = `${Math.round(effectivePdfZoom * 100)}%`;

  return (
    <ViewerModal
      ariaLabel={`Document viewer: ${title}`}
      title={`${title} · ${currentIndex + 1} / ${stack.pages.length}`}
      onContentSpaceChange={handleContentSpaceChange}
      headerActions={
        <>
          <button
            type="button"
            disabled={currentIndex <= 0}
            onClick={() => goToPage(currentIndex - 1)}
            aria-label="Previous page"
            className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[3px] px-2"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <span className="min-w-[3.2rem] text-center font-hud-data text-sm font-bold text-[#2B2118]">
            {currentIndex + 1} / {stack.pages.length}
          </span>

          <button
            type="button"
            disabled={currentIndex >= stack.pages.length - 1}
            onClick={() => goToPage(currentIndex + 1)}
            aria-label="Next page"
            className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[3px] px-2"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <span aria-hidden="true" className="mx-0.5 h-6 w-[1px] bg-[#8A6F4D]" />

          <button
            type="button"
            disabled={isAtMinZoom}
            onClick={() => applyPdfZoom(effectivePdfZoom * 0.8)}
            aria-label="Zoom out document (-)"
            className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[3px] px-2"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-pressed={isFit}
            onClick={() => {
              setIsFit(true);
              setPan({ x: 0, y: 0 });
            }}
            aria-label="Fit document to screen"
            className={[
              'min-h-[44px] rounded-[3px] px-2.5 font-hud-data text-xs font-bold',
              isFit ? 'hud-key-active' : 'hud-key',
            ].join(' ')}
          >
            Fit
          </button>
          <button
            type="button"
            aria-pressed={!isFit && Math.abs(effectivePdfZoom - 1) < 0.02}
            onClick={() => {
              setIsFit(false);
              setPdfZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            aria-label="Zoom document to 100% (1 PDF point per CSS pixel)"
            className={[
              'min-h-[44px] rounded-[3px] px-2.5 font-hud-data text-xs font-bold',
              !isFit && Math.abs(effectivePdfZoom - 1) < 0.02
                ? 'hud-key-active'
                : 'hud-key',
            ].join(' ')}
          >
            100%
          </button>
          <span
            aria-label={`Current zoom ${zoomPercentLabel}`}
            className="hidden min-w-[3rem] text-center font-hud-data text-xs font-bold text-[#5B4735] sm:inline-block"
          >
            {zoomPercentLabel}
          </span>
          <button
            type="button"
            disabled={isAtMaxZoom}
            onClick={() => applyPdfZoom(effectivePdfZoom * 1.25)}
            aria-label="Zoom in document (+)"
            className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[3px] px-2"
          >
            <Plus className="h-4 w-4" />
          </button>
        </>
      }
    >
      {/* Polite accessibility live announcement on page change */}
      <div aria-live="polite" className="sr-only">
        {`Page ${currentIndex + 1} of ${stack.pages.length}`}
      </div>

      <div
        ref={stageRef}
        style={{
          width: `${clipW}px`,
          height: `${clipH}px`,
          touchAction: 'none',
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

          if (pointersRef.current.size === 2) {
            const pts = Array.from(pointersRef.current.values());
            pinchStartRef.current = {
              dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
              zoom: effectivePdfZoom,
            };
            panStartRef.current = null;
            return;
          }

          if (!isFit && (cssW > clipW + 1 || cssH > clipH + 1)) {
            panStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              panX: pan.x,
              panY: pan.y,
            };
            return;
          }

          if (!isFit) {
            return;
          }

          // Interruptible corner/edge peel drag at Fit
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          const relY = (e.clientY - rect.top) / Math.max(1, rect.height);

          const peel = peelStateRef.current;
          if (peel.active) {
            stopRaf();
            peel.dragging = true;
            peel.settleTarget = null;
            peel.dragYRatio = relY;
            return;
          }

          if (relX >= 0.72 && currentIndexRef.current < stack.pages.length - 1) {
            peel.active = true;
            peel.dragging = true;
            peel.direction = 'next';
            peel.targetIndex = currentIndexRef.current + 1;
            peel.progress = Math.max(0.02, Math.min(0.98, 1 - relX));
            peel.dragYRatio = relY;
            drawStaticOrPeelFrame();
          } else if (relX <= 0.28 && currentIndexRef.current > 0) {
            peel.active = true;
            peel.dragging = true;
            peel.direction = 'prev';
            peel.targetIndex = currentIndexRef.current - 1;
            peel.progress = Math.max(0.02, Math.min(0.98, relX));
            peel.dragYRatio = relY;
            drawStaticOrPeelFrame();
          }
        }}
        onPointerMove={(e) => {
          if (!pointersRef.current.has(e.pointerId)) return;
          pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

          if (pointersRef.current.size === 2 && pinchStartRef.current) {
            const pts = Array.from(pointersRef.current.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            if (pinchStartRef.current.dist > 5) {
              applyPdfZoom(
                pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist)
              );
            }
            return;
          }

          if (!isFit && panStartRef.current) {
            const dx = e.clientX - panStartRef.current.x;
            const dy = e.clientY - panStartRef.current.y;
            setPan(
              clampDocPan(
                panStartRef.current.panX + dx,
                panStartRef.current.panY + dy,
                cssW,
                cssH,
                contentSpace.width,
                contentSpace.height
              )
            );
            return;
          }

          const peel = peelStateRef.current;
          if (!peel.active || !peel.dragging) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
          peel.progress =
            peel.direction === 'next'
              ? Math.max(0.01, Math.min(0.99, 1 - relX))
              : Math.max(0.01, Math.min(0.99, relX));
          peel.dragYRatio = relY;
          drawStaticOrPeelFrame();
        }}
        onPointerUp={(e) => {
          pointersRef.current.delete(e.pointerId);
          if (pointersRef.current.size < 2) pinchStartRef.current = null;
          if (pointersRef.current.size === 0) panStartRef.current = null;

          const peel = peelStateRef.current;
          if (peel.active && peel.dragging) {
            const complete = shouldCompletePeelRelease(peel.progress);
            if (prefersReducedMotion()) {
              peel.active = false;
              peel.dragging = false;
              if (complete) setCurrentIndex(peel.targetIndex);
              else drawStaticOrPeelFrame();
            } else {
              runSettleAnimation(complete ? 1 : 0);
            }
          }
        }}
        onPointerCancel={(e) => {
          pointersRef.current.delete(e.pointerId);
          pinchStartRef.current = null;
          panStartRef.current = null;
          const peel = peelStateRef.current;
          if (peel.active && peel.dragging) {
            runSettleAnimation(0);
          }
        }}
        className={[
          'relative overflow-hidden rounded-[2px] border border-[#2B2118]/35 bg-white shadow-[0_24px_60px_rgba(0,0,0,0.6)]',
          !isFit && (cssW > clipW + 1 || cssH > clipH + 1)
            ? 'cursor-grab active:cursor-grabbing'
            : 'cursor-pointer',
        ].join(' ')}
      >
        <canvas
          ref={displayCanvasRef}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: `${cssW}px`,
            height: `${cssH}px`,
            transform: `translate3d(calc(-50% + ${pan.x.toFixed(1)}px), calc(-50% + ${pan.y.toFixed(1)}px), 0)`,
            transformOrigin: 'center center',
          }}
          className="block will-change-transform"
        />
      </div>
    </ViewerModal>
  );
}
