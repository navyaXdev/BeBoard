import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Trash2, Upload, X } from 'lucide-react';
import { useArrowsStore } from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { type BuiltInShapeKind, MAX_SVG_FILE_BYTES } from '../../types/shape';
import { getAllBuiltInShapeIconSpecs } from '../../utils/shapeGeometry';
import {
  type ShapesPopoverLayout,
  computeShapesPopoverLayout,
} from '../../utils/shapePopoverLayout';

interface ShapesPopoverProps {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  deckRef: React.RefObject<HTMLElement | null>;
}

function CustomSvgThumbnail({
  svgMarkup,
  name,
}: {
  svgMarkup: string;
  name: string;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const nextUrl = URL.createObjectURL(blob);
    setUrl(nextUrl);
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [svgMarkup]);

  if (!url) {
    return <span className="h-6 w-6 rounded-[2px] bg-[var(--hud-paper)]/50" />;
  }

  return (
    <img
      src={url}
      alt={name}
      className="h-6 w-6 object-contain pointer-events-none select-none"
      draggable={false}
    />
  );
}

export function ShapesPopover({ anchorRef, deckRef }: ShapesPopoverProps) {
  const isOpen = useShapesStore((s) => s.isShapesPopoverOpen);
  const setShapesPopoverOpen = useShapesStore((s) => s.setShapesPopoverOpen);
  const createBuiltInShape = useShapesStore((s) => s.createBuiltInShape);
  const createCustomShape = useShapesStore((s) => s.createCustomShape);
  const uploadCustomSvg = useShapesStore((s) => s.uploadCustomSvg);
  const deleteCustomShapeAsset = useShapesStore((s) => s.deleteCustomShapeAsset);
  const customShapes = useShapesStore((s) => s.customShapes);

  const shapeIcons = useMemo(() => getAllBuiltInShapeIconSpecs(), []);
  const popoverRef = useRef<HTMLDivElement>(null);
  const svgInputRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [layout, setLayout] = useState<ShapesPopoverLayout | null>(null);

  useLayoutEffect(() => {
    if (!isOpen) {
      setLayout(null);
      return;
    }

    const updatePosition = () => {
      const vv = window.visualViewport;
      const vw = vv ? vv.width : document.documentElement.clientWidth || window.innerWidth;
      const vh = vv ? vv.height : document.documentElement.clientHeight || window.innerHeight;
      const measuredW = popoverRef.current?.offsetWidth || 376;

      const anchorRect = anchorRef.current?.getBoundingClientRect() ?? null;
      const deckRect = deckRef.current?.getBoundingClientRect() ?? null;

      setLayout(
        computeShapesPopoverLayout({
          viewportWidth: vw,
          viewportHeight: vh,
          viewportOffsetLeft: vv ? vv.offsetLeft : 0,
          viewportOffsetTop: vv ? vv.offsetTop : 0,
          popoverWidth: measuredW,
          anchorRect,
          deckRect,
          margin: 12,
        })
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [isOpen, anchorRef, deckRef]);

  useEffect(() => {
    if (!isOpen) {
      setUploadError(null);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShapesPopoverOpen(false);
        anchorRef.current?.focus();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      setShapesPopoverOpen(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isOpen, setShapesPopoverOpen, anchorRef]);

  const placeBuiltIn = (kind: BuiltInShapeKind) => {
    useRopesStore.getState().setRopeMode(false);
    useRopesStore.getState().selectRope(null);
    useArrowsStore.getState().cancelActiveTool();
    const getCenter = useCameraStore.getState().getBoardCenterPoint;
    const center = getCenter ? getCenter() : { x: 0, y: 0 };
    const occupied = [
      ...useNotesStore.getState().notes,
      ...usePhotosStore.getState().photos,
      ...useDocumentsStore.getState().pinnedDocs,
    ].map((it) => ({ x: it.x, y: it.y }));

    createBuiltInShape(
      kind,
      center?.x ?? 0,
      center?.y ?? 0,
      useBoardStore.getState().bounds,
      occupied
    );
    setShapesPopoverOpen(false);
  };

  const placeCustom = (assetId: string) => {
    useRopesStore.getState().setRopeMode(false);
    useRopesStore.getState().selectRope(null);
    useArrowsStore.getState().cancelActiveTool();
    const getCenter = useCameraStore.getState().getBoardCenterPoint;
    const center = getCenter ? getCenter() : { x: 0, y: 0 };
    const occupied = [
      ...useNotesStore.getState().notes,
      ...usePhotosStore.getState().photos,
      ...useDocumentsStore.getState().pinnedDocs,
    ].map((it) => ({ x: it.x, y: it.y }));

    createCustomShape(
      assetId,
      center?.x ?? 0,
      center?.y ?? 0,
      useBoardStore.getState().bounds,
      occupied
    );
    setShapesPopoverOpen(false);
  };

  const handleSvgFiles = async (files: File[]) => {
    setUploadError(null);
    const file = files[0];
    if (!file) return;

    const looksSvg =
      file.name.toLowerCase().endsWith('.svg') ||
      file.type === 'image/svg+xml';
    if (!looksSvg) {
      setUploadError('Only .svg vector files are supported.');
      return;
    }
    if (file.size <= 0 || file.size > MAX_SVG_FILE_BYTES) {
      setUploadError(
        `SVG file must be under ${Math.round(MAX_SVG_FILE_BYTES / 1024)} KB.`
      );
      return;
    }

    try {
      const text = await file.text();
      const res = uploadCustomSvg(file.name, text, file.size);
      if (!res.ok) {
        setUploadError(res.error);
      }
    } catch {
      setUploadError('Could not read the selected SVG file.');
    }
  };

  if (!isOpen) return null;

  return (
    /* Outer fixed shell has NO .hud-paper-sheet class so relative paper stacking never overrides position: fixed */
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Shapes and custom SVG selector"
      onPointerDown={(e) => e.stopPropagation()}
      style={
        layout
          ? {
              left: `${layout.left}px`,
              bottom: `${layout.bottom}px`,
              maxHeight: `${layout.maxHeight}px`,
            }
          : {
              left: '12px',
              bottom: '104px',
              maxHeight: 'calc(100vh - 128px)',
              visibility: 'hidden',
            }
      }
      className="fixed z-40 flex w-[min(24.5rem,calc(100vw-24px))] flex-col"
    >
      <div
        style={layout ? { maxHeight: `${layout.maxHeight}px` } : undefined}
        className="hud-paper-sheet hud-paper-curl flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[4px] p-3"
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />

        {/* Pinned Header + Close button (always visible while grid scrolls) */}
        <div className="relative z-10 flex shrink-0 items-center justify-between border-b border-[var(--hud-paper-border)]/55 pb-2">
          <div>
            <h2 className="font-hud-heading text-sm leading-none tracking-[0.1em] text-[var(--hud-ink)]">
              Shapes ({shapeIcons.length})
            </h2>
            <p className="mt-0.5 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              Click a shape to pin it onto the board
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShapesPopoverOpen(false);
              anchorRef.current?.focus();
            }}
            aria-label="Close shapes selector"
            className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Independently scrollable 20 built-in shapes grid */}
        <div
          role="grid"
          aria-label="20 built-in shapes"
          className="relative z-10 mt-2.5 min-h-[120px] flex-1 overflow-y-auto pr-1"
        >
          <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 pb-1">
            {shapeIcons.map((item) => (
              <button
                key={item.kind}
                type="button"
                onClick={() => placeBuiltIn(item.kind)}
                title={item.label}
                aria-label={`Add ${item.label}`}
                className="hud-key flex h-[54px] flex-col items-center justify-center gap-1 rounded-[3px] px-1"
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5 shrink-0"
                  aria-hidden="true"
                >
                  {item.icon.strokePaths.map((d, i) => (
                    <path
                      key={`s-${i}`}
                      d={d}
                      fill={item.supportsFill ? 'rgba(201,164,106,0.35)' : 'none'}
                      stroke="#2B2118"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ))}
                  {item.icon.fillPaths.map((d, i) => (
                    <path key={`f-${i}`} d={d} fill="#2B2118" />
                  ))}
                </svg>
                <span className="w-full truncate text-center font-hud-data text-[10px] font-bold leading-none text-[var(--hud-ink)]">
                  {item.label}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Compact pinned Custom SVG Upload footer (saved custom thumbnails scroll internally) */}
        <div className="relative z-10 mt-2 shrink-0 border-t border-dashed border-[var(--hud-paper-border)]/60 pt-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-hud-heading text-xs tracking-[0.08em] text-[var(--hud-ink)]">
                Custom Shapes (SVG)
              </h3>
              <p className="truncate font-hud-data text-[11px] font-semibold text-[var(--hud-ink-soft)]">
                {customShapes.length} saved · Sanitized upload
              </p>
            </div>
            <input
              ref={svgInputRef}
              type="file"
              accept=".svg,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                const list = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (list.length > 0) void handleSvgFiles(list);
              }}
            />
            <button
              type="button"
              onClick={() => svgInputRef.current?.click()}
              className="hud-key flex h-8 shrink-0 items-center gap-1.5 rounded-[3px] px-2.5 font-hud-data text-xs font-bold text-[var(--hud-ink)]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload SVG</span>
            </button>
          </div>

          {uploadError && (
            <p
              role="alert"
              className="mt-1.5 rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-danger-bg)] px-2 py-1 font-hud-data text-xs font-bold text-[var(--hud-red-ink)]"
            >
              {uploadError}
            </p>
          )}

          {customShapes.length > 0 ? (
            <div className="mt-2 max-h-[118px] overflow-y-auto pr-1">
              <div className="grid grid-cols-4 gap-1.5 pb-0.5">
                {customShapes.map((asset) => (
                  <div key={asset.id} className="relative group">
                    <button
                      type="button"
                      onClick={() => placeCustom(asset.id)}
                      title={`Add ${asset.name}`}
                      aria-label={`Add custom shape ${asset.name}`}
                      className="hud-key flex h-[54px] w-full flex-col items-center justify-center gap-1 rounded-[3px] px-1"
                    >
                      <CustomSvgThumbnail svgMarkup={asset.svgMarkup} name={asset.name} />
                      <span className="w-full truncate text-center font-hud-data text-[10px] font-bold leading-none text-[var(--hud-ink)]">
                        {asset.name}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteCustomShapeAsset(asset.id);
                      }}
                      title={`Remove ${asset.name}`}
                      aria-label={`Remove ${asset.name} from custom shapes`}
                      className="absolute -right-1 -top-1 flex sm:hidden sm:group-hover:flex sm:focus:flex h-4 w-4 items-center justify-center rounded-full border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] text-[var(--hud-red)] shadow-sm"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-1.5 font-hud-data text-[11px] text-[var(--hud-ink-soft)]">
              Upload a clean `.svg` (max 256 KB). Scripts &amp; external URIs are blocked.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
