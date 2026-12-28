import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  Link2,
  Lock,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useShapesStore } from '../../store/useShapesStore';
import { deleteBoardSelection } from '../../utils/groupOperations';
import { useViewerStore } from '../../store/useViewerStore';
import {
  type BoardShape,
  type CustomShapeAsset,
  MAX_SHAPE_EXTENT,
  MAX_SHAPE_STROKE_WIDTH,
  MIN_SHAPE_EXTENT,
  MIN_SHAPE_STROKE_WIDTH,
  type ShapeStrokeDash,
  getShapeDefinition,
  shapeSupportsBackground,
} from '../../types/shape';
import { getBuiltInShapeIconPaths } from '../../utils/shapeGeometry';
import { LayerOrderButtons } from './LayerOrderButtons';
import { ShapeColorControl } from './ShapeColorControl';

function ShapeHeaderPreview({
  shape,
  customAsset,
  supportsFill,
}: {
  shape: BoardShape;
  customAsset: CustomShapeAsset | undefined;
  supportsFill: boolean;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (shape.shapeType !== 'custom' || !customAsset?.svgMarkup) {
      setBlobUrl(null);
      return;
    }
    const blob = new Blob([customAsset.svgMarkup], {
      type: 'image/svg+xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [shape.shapeType, customAsset?.svgMarkup]);

  const builtInIcon = useMemo(() => {
    if (shape.shapeType !== 'builtin') return null;
    return getBuiltInShapeIconPaths(shape.builtInKind ?? 'rectangle');
  }, [shape.shapeType, shape.builtInKind]);

  return (
    <div
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] border border-[var(--hud-ink)]/55 bg-[var(--hud-key-bg)] shadow-[inset_0_1px_2px_rgba(43,33,24,0.14)]"
    >
      {shape.shapeType === 'custom' && blobUrl ? (
        <img
          src={blobUrl}
          alt=""
          className="h-5 w-5 object-contain pointer-events-none select-none"
          draggable={false}
        />
      ) : builtInIcon ? (
        <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0">
          {builtInIcon.strokePaths.map((d, i) => (
            <path
              key={`s-${i}`}
              d={d}
              fill={supportsFill ? shape.fillColor ?? 'rgba(201,164,106,0.25)' : 'none'}
              stroke="#2B2118"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
          {builtInIcon.fillPaths.map((d, i) => (
            <path key={`f-${i}`} d={d} fill="#2B2118" />
          ))}
        </svg>
      ) : (
        <span className="h-4 w-4 rounded-[2px] border border-[var(--hud-ink)]/50 bg-[var(--hud-paper)]" />
      )}
    </div>
  );
}

/**
 * Buffered numeric input that avoids mutating the shape or spamming undo history
 * mid-typing. Commits validated numbers on Enter or blur; Escape reverts draft.
 */
function BufferedNumberInput({
  label,
  value,
  min,
  max,
  step = 0.1,
  disabled = false,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onCommit: (next: number) => void;
}) {
  const formatted = useMemo(() => String(Number(value.toFixed(2))), [value]);
  const [draft, setDraft] = useState(formatted);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatted);
    }
  }, [formatted, focused]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft(formatted);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(formatted);
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setDraft(String(Number(clamped.toFixed(2))));
    if (Math.abs(clamped - value) > 1e-4) {
      onCommit(clamped);
    }
  };

  return (
    <label className="flex min-w-0 flex-col gap-1 font-bold">
      <span className="text-[11px] text-[var(--hud-ink-soft)]">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={draft}
        onFocus={(e) => {
          setFocused(true);
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commit();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setDraft(formatted);
            e.currentTarget.blur();
          }
        }}
        className="h-8 w-full min-w-0 rounded-[2px] border border-[var(--hud-ink)]/75 bg-[var(--hud-input-bg)] px-2 py-1 font-hud-data text-xs font-bold text-[var(--hud-ink)] focus:border-[var(--hud-ink)] focus:outline-2 focus:outline-[var(--hud-focus-ring)] focus:outline-offset-0 disabled:opacity-60"
      />
    </label>
  );
}

function DashPreviewLine({ dash }: { dash: ShapeStrokeDash }) {
  const strokeDasharray =
    dash === 'dashed' ? '5 3' : dash === 'dotted' ? '1.5 3' : undefined;
  return (
    <svg viewBox="0 0 28 6" className="h-1.5 w-6 shrink-0" aria-hidden="true">
      <line
        x1="1"
        y1="3"
        x2="27"
        y2="3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap={dash === 'dotted' ? 'round' : 'butt'}
        strokeDasharray={strokeDasharray}
      />
    </svg>
  );
}

export function ShapeInspector() {
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const selectedShapeId = useShapesStore((s) => s.selectedShapeId);
  const shapes = useShapesStore((s) => s.shapes);
  const customShapes = useShapesStore((s) => s.customShapes);
  const canUndo = useShapesStore((s) => s.past.length > 0);
  const canRedo = useShapesStore((s) => s.future.length > 0);
  const statusMessage = useShapesStore((s) => s.statusMessage);

  const updateShapeStyle = useShapesStore((s) => s.updateShapeStyle);
  const duplicateShape = useShapesStore((s) => s.duplicateShape);
  const flipShapeDirection = useShapesStore((s) => s.flipShapeDirection);
  const toggleShapeLock = useShapesStore((s) => s.toggleShapeLock);
  const selectShape = useShapesStore((s) => s.selectShape);
  const undo = useShapesStore((s) => s.undo);
  const redo = useShapesStore((s) => s.redo);
  const bounds = useBoardStore((s) => s.bounds);

  // Collapses an entire slider drag into ONE undo history snapshot while keeping live 60 FPS preview
  const sliderRecordedRef = useRef<string | null>(null);
  const endSliderGesture = useCallback(() => {
    sliderRecordedRef.current = null;
  }, []);

  const updateSliderStyle = useCallback(
    (
      shapeId: string,
      key: string,
      patch: Parameters<typeof updateShapeStyle>[1]
    ) => {
      const token = `${shapeId}:${key}`;
      const recordHistory = sliderRecordedRef.current !== token;
      sliderRecordedRef.current = token;
      updateShapeStyle(shapeId, patch, undefined, { recordHistory });
    },
    [updateShapeStyle]
  );

  useEffect(() => {
    sliderRecordedRef.current = null;
  }, [selectedShapeId]);

  useEffect(() => {
    window.addEventListener('pointerup', endSliderGesture);
    window.addEventListener('pointercancel', endSliderGesture);
    return () => {
      window.removeEventListener('pointerup', endSliderGesture);
      window.removeEventListener('pointercancel', endSliderGesture);
    };
  }, [endSliderGesture]);

  const shape = selectedShapeId
    ? shapes.find((sh) => sh.id === selectedShapeId) ?? null
    : null;

  if (!shape || isViewerOpen) return null;

  const def =
    shape.shapeType === 'builtin'
      ? getShapeDefinition(shape.builtInKind)
      : null;
  const customAsset =
    shape.shapeType === 'custom' && shape.customShapeId
      ? customShapes.find((a) => a.id === shape.customShapeId)
      : undefined;
  const title =
    shape.shapeType === 'custom'
      ? customAsset?.name ?? shape.label ?? 'Custom SVG'
      : def?.label ?? 'Shape';

  const supportsFill = shape.shapeType === 'custom' || Boolean(def?.supportsFill);
  const supportsBackground = shapeSupportsBackground(shape);
  const isBracket = shape.shapeType === 'builtin' && shape.builtInKind === 'bracket';
  const supportsCornerRadius = Boolean(def?.supportsCornerRadius);
  const rotDeg = Math.round((shape.rotation * 180) / Math.PI);
  const opacityPct = Math.round(shape.opacity * 100);

  return (
    /* Outer fixed wrapper stays clear of top dossier tab, right panels & bottom control deck */
    <aside
      aria-label="Shape properties inspector"
      className="fixed left-3 top-[96px] sm:left-4 sm:top-[104px] z-30 flex w-[min(21.5rem,calc(100vw-24px))] max-h-[calc(100dvh-232px)] min-[1040px]:max-h-[calc(100dvh-208px)] flex-col"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="hud-paper-sheet hud-paper-curl flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[4px] p-3.5">
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[4px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-2 top-2" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-2 top-2" />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-2 bottom-2" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-2 bottom-2" />

        {/* Pinned Header: stays visible while property sections scroll */}
        <div className="relative z-10 flex shrink-0 flex-col gap-2.5 border-b border-[var(--hud-paper-border)]/55 pb-2.5">
          <div className="flex items-start gap-2.5">
            <ShapeHeaderPreview
              shape={shape}
              customAsset={customAsset}
              supportsFill={supportsFill}
            />
            <div className="min-w-0 flex-1">
              <h2 className="break-words font-hud-heading text-sm leading-tight text-[var(--hud-ink)]">
                {title}
              </h2>
              <p className="mt-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
                {shape.locked
                  ? 'Locked on board'
                  : `${shape.width.toFixed(1)} × ${shape.height.toFixed(1)} u`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => selectShape(null)}
              title="Close inspector (Esc)"
              aria-label="Close shape properties"
              className="hud-key flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Grouped header actions: Undo/Redo | Lock / Duplicate / Delete */}
          <div className="flex items-center gap-1.5" role="group" aria-label="Shape actions">
            <div className="flex flex-1 items-center gap-1">
              <button
                type="button"
                disabled={!canUndo}
                onClick={() => {
                  endSliderGesture();
                  undo();
                }}
                title="Undo shape change"
                aria-label="Undo shape change"
                className="hud-key flex h-8 flex-1 items-center justify-center rounded-[2px]"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={() => {
                  endSliderGesture();
                  redo();
                }}
                title="Redo shape change"
                aria-label="Redo shape change"
                className="hud-key flex h-8 flex-1 items-center justify-center rounded-[2px]"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <span aria-hidden="true" className="h-5 w-[1px] bg-[var(--hud-paper-stitch)]/60" />

            <div className="flex flex-[1.5] items-center gap-1">
              <button
                type="button"
                onClick={() => toggleShapeLock(shape.id)}
                aria-pressed={shape.locked}
                title={shape.locked ? 'Unlock shape' : 'Lock shape'}
                aria-label={shape.locked ? 'Unlock shape' : 'Lock shape'}
                className="hud-key flex h-8 flex-1 items-center justify-center rounded-[2px]"
              >
                {shape.locked ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Unlock className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => duplicateShape(shape.id, bounds)}
                title="Duplicate shape"
                aria-label="Duplicate shape"
                className="hud-key flex h-8 flex-1 items-center justify-center rounded-[2px]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={shape.locked}
                onClick={() => deleteBoardSelection([{ kind: 'shape', id: shape.id }])}
                title={shape.locked ? 'Unlock before deleting' : 'Delete shape (Delete)'}
                aria-label="Delete shape"
                className="hud-key flex h-8 flex-1 items-center justify-center rounded-[2px] border-[var(--hud-red)]/60 text-[var(--hud-red)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Independently Scrollable Property Sections */}
        <div className="hud-thin-scroll relative z-10 mt-2.5 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden overscroll-contain pb-1 pr-1.5 font-hud-data text-xs text-[var(--hud-ink)]">
          {statusMessage && (
            <p
              role="status"
              className="rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-danger-bg)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--hud-red-ink)]"
            >
              {statusMessage}
            </p>
          )}

          {/* FILL SECTION */}
          <section aria-label="Fill properties" className="flex min-w-0 flex-col gap-2.5">
            <h3 className="font-hud-heading text-[11px] tracking-[0.1em] text-[var(--hud-ink-soft)]">
              Fill
            </h3>
            <ShapeColorControl
              label="Fill Color"
              value={shape.fillColor}
              fallbackPickerHex="#C9A46A"
              allowTransparent
              disabled={shape.locked}
              unsupportedNote={supportsFill ? undefined : 'Outline-only shape'}
              onChange={(fillColor) => updateShapeStyle(shape.id, { fillColor })}
            />
            <ShapeColorControl
              label="Background Color"
              value={shape.backgroundColor}
              fallbackPickerHex="#D8C49A"
              allowTransparent
              disabled={shape.locked}
              unsupportedNote={supportsBackground ? undefined : 'N/A (single surface)'}
              onChange={(backgroundColor) =>
                updateShapeStyle(shape.id, { backgroundColor })
              }
            />
          </section>

          {/* BORDER SECTION */}
          <section
            aria-label="Border properties"
            className="flex min-w-0 flex-col gap-2.5 border-t border-dashed border-[var(--hud-paper-border)]/55 pt-3"
          >
            <h3 className="font-hud-heading text-[11px] tracking-[0.1em] text-[var(--hud-ink-soft)]">
              Border
            </h3>

            <ShapeColorControl
              label="Border Color"
              value={shape.strokeColor}
              fallbackPickerHex="#EADBB8"
              allowTransparent={supportsFill}
              transparentLabel="None"
              disabled={shape.locked}
              onChange={(strokeColor) => updateShapeStyle(shape.id, { strokeColor })}
            />

            <div
              className={[
                'grid min-w-0 grid-cols-2 gap-3 pt-0.5',
                shape.locked ? 'opacity-50 pointer-events-none' : '',
              ].join(' ')}
            >
              <label className="flex min-w-0 flex-col gap-1.5 font-bold">
                <span className="flex items-center justify-between gap-1">
                  <span>Border Width</span>
                  <span className="text-[var(--hud-ink-soft)]">
                    {Math.round(shape.strokeWidth * 100)}
                  </span>
                </span>
                <input
                  type="range"
                  min={MIN_SHAPE_STROKE_WIDTH}
                  max={MAX_SHAPE_STROKE_WIDTH}
                  step={0.01}
                  value={shape.strokeWidth}
                  onPointerUp={endSliderGesture}
                  onBlur={endSliderGesture}
                  onChange={(e) =>
                    updateSliderStyle(shape.id, 'strokeWidth', {
                      strokeWidth: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#2B2118]"
                />
              </label>

              <label className="flex min-w-0 flex-col gap-1.5 font-bold">
                <span className="flex items-center justify-between gap-1">
                  <span>Opacity</span>
                  <span className="text-[var(--hud-ink-soft)]">{opacityPct}%</span>
                </span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={shape.opacity}
                  onPointerUp={endSliderGesture}
                  onBlur={endSliderGesture}
                  onChange={(e) =>
                    updateSliderStyle(shape.id, 'opacity', {
                      opacity: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#2B2118]"
                />
              </label>
            </div>

            {shape.shapeType === 'builtin' && (
              <div
                className={[
                  'flex min-w-0 flex-col gap-2 pt-0.5',
                  shape.locked ? 'opacity-50 pointer-events-none' : '',
                ].join(' ')}
              >
                <span className="font-bold">Border Style</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['solid', 'dashed', 'dotted'] as const).map((dash) => (
                    <button
                      key={dash}
                      type="button"
                      aria-pressed={shape.strokeDash === dash}
                      onClick={() => updateShapeStyle(shape.id, { strokeDash: dash })}
                      className="hud-key flex min-h-[32px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[2px] px-2 py-1 text-[11px] font-bold capitalize"
                    >
                      <DashPreviewLine dash={dash} />
                      <span>{dash}</span>
                    </button>
                  ))}
                </div>
                {isBracket && (
                  <button
                    type="button"
                    onClick={() => flipShapeDirection(shape.id)}
                    title="Flip bracket orientation (180°)"
                    aria-label="Flip bracket orientation"
                    className="hud-key flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-[2px] px-2.5 text-xs font-bold"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>Flip Orientation</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* GEOMETRY SECTION */}
          <section
            aria-label="Geometry properties"
            className={[
              'flex min-w-0 flex-col gap-2.5 border-t border-dashed border-[var(--hud-paper-border)]/55 pt-3',
              shape.locked ? 'opacity-50 pointer-events-none' : '',
            ].join(' ')}
          >
            <h3 className="font-hud-heading text-[11px] tracking-[0.1em] text-[var(--hud-ink-soft)]">
              Geometry
            </h3>

            {supportsCornerRadius && (
              <label className="flex min-w-0 flex-col gap-1.5 font-bold">
                <span className="flex items-center justify-between gap-1">
                  <span>Corner Roundness</span>
                  <span className="text-[var(--hud-ink-soft)]">
                    {Math.round(shape.cornerRadiusRatio * 100)}%
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={0.45}
                  step={0.03}
                  value={shape.cornerRadiusRatio}
                  onPointerUp={endSliderGesture}
                  onBlur={endSliderGesture}
                  onChange={(e) =>
                    updateSliderStyle(shape.id, 'cornerRadiusRatio', {
                      cornerRadiusRatio: Number(e.target.value),
                    })
                  }
                  className="w-full accent-[#2B2118]"
                />
              </label>
            )}

            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
              <BufferedNumberInput
                label="Width (u)"
                value={shape.width}
                min={MIN_SHAPE_EXTENT}
                max={MAX_SHAPE_EXTENT}
                disabled={shape.locked}
                onCommit={(width) => updateShapeStyle(shape.id, { width }, bounds)}
              />

              <button
                type="button"
                aria-pressed={shape.lockAspect}
                onClick={() =>
                  updateShapeStyle(shape.id, { lockAspect: !shape.lockAspect })
                }
                title={shape.lockAspect ? 'Aspect ratio locked' : 'Lock aspect ratio'}
                aria-label="Toggle lock aspect ratio"
                className="hud-key flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px]"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>

              <BufferedNumberInput
                label="Height (u)"
                value={shape.height}
                min={MIN_SHAPE_EXTENT}
                max={MAX_SHAPE_EXTENT}
                disabled={shape.locked}
                onCommit={(height) => updateShapeStyle(shape.id, { height }, bounds)}
              />
            </div>

            <div className="flex min-w-0 items-end justify-between gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1.5 font-bold">
                <span className="flex items-center justify-between gap-1">
                  <span>Rotation</span>
                  <span className="text-[var(--hud-ink-soft)]">{rotDeg}°</span>
                </span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={5}
                  value={rotDeg}
                  onPointerUp={endSliderGesture}
                  onBlur={endSliderGesture}
                  onChange={(e) => {
                    const rad = (Number(e.target.value) * Math.PI) / 180;
                    updateSliderStyle(shape.id, 'rotation', { rotation: rad });
                  }}
                  className="w-full accent-[#2B2118]"
                />
              </label>
              <button
                type="button"
                onClick={() => updateShapeStyle(shape.id, { rotation: 0 })}
                title="Reset rotation to 0°"
                aria-label="Reset rotation"
                className="hud-key flex h-8 shrink-0 items-center gap-1 rounded-[2px] px-2.5 text-[11px] font-bold"
              >
                <RotateCcw className="h-3 w-3" />
                <span>0°</span>
              </button>
            </div>
          </section>

          {/* LAYER ORDER SECTION */}
          <section
            aria-label="Layer order properties"
            className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--hud-paper-border)]/55 pt-3"
          >
            <h3 className="font-hud-heading text-[11px] tracking-[0.1em] text-[var(--hud-ink-soft)]">
              Layer Order
            </h3>
            <LayerOrderButtons kind="shape" id={shape.id} compact />
          </section>
        </div>
      </div>
    </aside>
  );
}
