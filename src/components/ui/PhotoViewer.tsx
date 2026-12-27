import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, MessageSquare, Minus, Plus } from 'lucide-react';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useViewerStore } from '../../store/useViewerStore';
import { defaultImageStorage } from '../../utils/imageStorage';
import {
  clampPhotoPan,
  computePhotoFitDimensions,
  computePhotoMaxScale,
  computeWheelZoomAtPointer,
  togglePhotoDoubleClickZoom,
} from '../../utils/viewerMath';
import { ViewerModal } from './ViewerModal';

export function PhotoViewer() {
  const activeViewer = useViewerStore((s) => s.activeViewer);
  const forceCloseViewerImmediate = useViewerStore((s) => s.forceCloseViewerImmediate);
  const photos = usePhotosStore((s) => s.photos);
  const startCaptionEditing = usePhotosStore((s) => s.startCaptionEditing);

  const photo =
    activeViewer?.kind === 'photo'
      ? photos.find((p) => p.id === activeViewer.id) ?? null
      : null;

  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 800, h: 600 });

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1200,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const stageRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Load original blob cleanly, wait for img.decode(), and revoke URLs on close/unmount
  useEffect(() => {
    if (!photo) return;
    let active = true;
    let createdUrl: string | null = null;
    let decodedImg: HTMLImageElement | null = null;

    setStatus('loading');
    setScale(1);
    setPan({ x: 0, y: 0 });

    defaultImageStorage
      .load(photo.imageId)
      .then(async (blob) => {
        if (!active) return;
        if (!blob) {
          setStatus('missing');
          return;
        }
        createdUrl = URL.createObjectURL(blob);
        const loader = new Image();
        loader.src = createdUrl;
        decodedImg = loader;
        try {
          if (typeof loader.decode === 'function') {
            await loader.decode();
          } else {
            await new Promise<void>((res, rej) => {
              loader.onload = () => res();
              loader.onerror = () => rej(new Error('decode failed'));
            });
          }
        } catch {
          if (!loader.complete || loader.naturalWidth === 0) {
            if (active) setStatus('missing');
            return;
          }
        }
        if (!active) return;
        setNaturalSize({
          w: loader.naturalWidth || 800,
          h: loader.naturalHeight || 600,
        });
        setImgUrl(createdUrl);
        setStatus('ready');
      })
      .catch(() => {
        if (active) setStatus('missing');
      });

    return () => {
      active = false;
      if (decodedImg) {
        decodedImg.src = '';
        decodedImg = null;
      }
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
      setImgUrl(null);
    };
  }, [photo?.imageId, photo?.id]);

  const stageMaxW = Math.max(240, viewport.w - 32);
  const stageMaxH = Math.max(220, viewport.h - 150);
  const fitDims = computePhotoFitDimensions(naturalSize.w, naturalSize.h, stageMaxW, stageMaxH);
  const maxScale = computePhotoMaxScale(naturalSize.w, fitDims.width);

  const applyScale = useCallback(
    (nextScale: number, offsetX = 0, offsetY = 0) => {
      const clampedScale = Math.max(1, Math.min(maxScale, nextScale));
      const res = computeWheelZoomAtPointer({
        oldScale: scale,
        newScale: clampedScale,
        panX: pan.x,
        panY: pan.y,
        pointerOffsetFromCenterX: offsetX,
        pointerOffsetFromCenterY: offsetY,
        fitW: fitDims.width,
        fitH: fitDims.height,
        containerW: stageMaxW,
        containerH: stageMaxH,
      });
      setScale(res.scale);
      setPan({ x: res.panX, y: res.panY });
    },
    [maxScale, scale, pan.x, pan.y, fitDims.width, fitDims.height, stageMaxW, stageMaxH]
  );

  // Non-passive wheel zoom at pointer
  useEffect(() => {
    const el = stageRef.current;
    if (!el || status !== 'ready') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = el.getBoundingClientRect();
      const offX = e.clientX - (rect.left + rect.width / 2);
      const offY = e.clientY - (rect.top + rect.height / 2);
      const factor = e.deltaY < 0 ? 1.16 : 0.86;
      applyScale(scale * factor, offX, offY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [status, scale, applyScale]);

  // Keyboard pan & zoom controls (+, -, 0, arrows) blocked from board
  useEffect(() => {
    if (!photo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key;
      if (key === '+' || key === '=') {
        e.preventDefault();
        e.stopPropagation();
        applyScale(scale * 1.25);
      } else if (key === '-' || key === '_') {
        e.preventDefault();
        e.stopPropagation();
        applyScale(scale * 0.8);
      } else if (key === '0') {
        e.preventDefault();
        e.stopPropagation();
        setScale(1);
        setPan({ x: 0, y: 0 });
      } else if (
        scale > 1.01 &&
        (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 90 : 40;
        const dx = key === 'ArrowLeft' ? step : key === 'ArrowRight' ? -step : 0;
        const dy = key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0;
        setPan((prev) =>
          clampPhotoPan(
            prev.x + dx,
            prev.y + dy,
            fitDims.width,
            fitDims.height,
            scale,
            stageMaxW,
            stageMaxH
          )
        );
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [photo, scale, applyScale, fitDims.width, fitDims.height, stageMaxW, stageMaxH]);

  if (!photo) return null;

  const captionLabel = photo.caption || 'Photo';
  const zoom100Scale = Math.max(1, Math.min(maxScale, naturalSize.w / Math.max(1, fitDims.width)));

  const handleOpenCaption = () => {
    const id = photo.id;
    forceCloseViewerImmediate();
    startCaptionEditing(id);
  };

  return (
    <ViewerModal
      ariaLabel={`Photo viewer: ${captionLabel}`}
      title={photo.caption ? `Photo · ${photo.caption}` : 'Photo Viewer'}
      backdropClassName="bg-black/88"
      headerActions={
        <>
          <button
            type="button"
            disabled={scale <= 1.01}
            onClick={() => applyScale(scale * 0.8)}
            aria-label="Zoom out photo (-)"
            className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[3px] px-2"
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setScale(1);
              setPan({ x: 0, y: 0 });
            }}
            aria-label="Fit photo to screen"
            className="hud-key min-h-[44px] rounded-[3px] px-2.5 font-hud-data text-xs font-bold"
          >
            Fit
          </button>
          <button
            type="button"
            onClick={() => applyScale(zoom100Scale)}
            aria-label="Zoom photo to 100%"
            className="hud-key min-h-[44px] rounded-[3px] px-2.5 font-hud-data text-xs font-bold"
          >
            100%
          </button>
          <button
            type="button"
            disabled={scale >= maxScale - 0.01}
            onClick={() => applyScale(scale * 1.25)}
            aria-label="Zoom in photo (+)"
            className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[3px] px-2"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleOpenCaption}
            aria-label="Edit photo caption"
            className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[3px] px-3 font-hud-heading text-xs"
          >
            <MessageSquare className="h-4 w-4" />
            <span className="hidden sm:inline">Caption</span>
          </button>
        </>
      }
      footer={
        photo.caption ? (
          <p className="max-w-[min(42rem,calc(100vw-24px))] rounded-[3px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-3 py-1.5 text-center font-hud-note text-lg text-[var(--hud-ink)] shadow">
            {photo.caption}
          </p>
        ) : null
      }
    >
      <div
        ref={stageRef}
        style={{
          width: `${fitDims.width}px`,
          height: `${fitDims.height}px`,
          touchAction: 'none',
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (status !== 'ready') return;
          const res = togglePhotoDoubleClickZoom(scale, maxScale);
          if (res.resetPan) {
            setScale(1);
            setPan({ x: 0, y: 0 });
          } else if (stageRef.current) {
            const rect = stageRef.current.getBoundingClientRect();
            applyScale(
              res.scale,
              e.clientX - (rect.left + rect.width / 2),
              e.clientY - (rect.top + rect.height / 2)
            );
          }
        }}
        onPointerDown={(e) => {
          if (status !== 'ready') return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

          if (pointersRef.current.size === 2) {
            const pts = Array.from(pointersRef.current.values());
            pinchStartRef.current = {
              dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
              scale,
            };
            dragStartRef.current = null;
          } else if (pointersRef.current.size === 1 && scale > 1.01) {
            dragStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              panX: pan.x,
              panY: pan.y,
            };
          }
        }}
        onPointerMove={(e) => {
          if (!pointersRef.current.has(e.pointerId)) return;
          pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

          if (pointersRef.current.size === 2 && pinchStartRef.current) {
            const pts = Array.from(pointersRef.current.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            if (pinchStartRef.current.dist > 5) {
              applyScale(pinchStartRef.current.scale * (dist / pinchStartRef.current.dist));
            }
          } else if (pointersRef.current.size === 1 && dragStartRef.current && scale > 1.01) {
            const dx = e.clientX - dragStartRef.current.x;
            const dy = e.clientY - dragStartRef.current.y;
            setPan(
              clampPhotoPan(
                dragStartRef.current.panX + dx,
                dragStartRef.current.panY + dy,
                fitDims.width,
                fitDims.height,
                scale,
                stageMaxW,
                stageMaxH
              )
            );
          }
        }}
        onPointerUp={(e) => {
          pointersRef.current.delete(e.pointerId);
          if (pointersRef.current.size < 2) pinchStartRef.current = null;
          if (pointersRef.current.size === 0) dragStartRef.current = null;
        }}
        onPointerCancel={(e) => {
          pointersRef.current.delete(e.pointerId);
          pinchStartRef.current = null;
          dragStartRef.current = null;
        }}
        className={[
          'relative flex items-center justify-center overflow-hidden rounded-[3px] border border-white/15 bg-[#111] shadow-[0_24px_60px_rgba(0,0,0,0.75)]',
          scale > 1.01 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in',
        ].join(' ')}
      >
        {status === 'loading' && (
          <div className="flex h-full w-full animate-pulse flex-col items-center justify-center gap-2 bg-[#23201C] text-[var(--hud-active-fg)]">
            <Maximize2 className="h-8 w-8 opacity-50" />
            <span className="font-hud-data text-sm font-bold">Loading photo...</span>
          </div>
        )}

        {status === 'missing' && (
          <div className="flex h-full w-full flex-col items-center justify-center bg-[#23201C] px-4 text-center text-[var(--hud-active-fg)]">
            <span className="font-hud-heading text-base text-[#E57368]">Image missing</span>
            <span className="mt-1 font-hud-data text-xs text-[var(--hud-active-fg)]">
              The original image file is unavailable on this device.
            </span>
          </div>
        )}

        {status === 'ready' && imgUrl && (
          <img
            src={imgUrl}
            alt={captionLabel}
            draggable={false}
            style={{
              width: `${fitDims.width}px`,
              height: `${fitDims.height}px`,
              transform: `translate3d(${pan.x.toFixed(1)}px, ${pan.y.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`,
              transformOrigin: 'center center',
            }}
            className="select-none object-contain will-change-transform"
          />
        )}
      </div>
    </ViewerModal>
  );
}
