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
import { useViewerStore } from '../../store/useViewerStore';
import {
  MAX_SHAPE_EXTENT,
  MAX_SHAPE_STROKE_WIDTH,
  MIN_SHAPE_EXTENT,
  MIN_SHAPE_STROKE_WIDTH,
  getShapeDefinition,
  shapeSupportsBackground,
} from '../../types/shape';
import { LayerOrderButtons } from './LayerOrderButtons';
import { ShapeColorControl } from './ShapeColorControl';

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
  const deleteShape = useShapesStore((s) => s.deleteShape);
  const flipShapeDirection = useShapesStore((s) => s.flipShapeDirection);
  const toggleShapeLock = useShapesStore((s) => s.toggleShapeLock);
  const selectShape = useShapesStore((s) => s.selectShape);
  const undo = useShapesStore((s) => s.undo);
  const redo = useShapesStore((s) => s.redo);
  const bounds = useBoardStore((s) => s.bounds);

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
  const isLineLike = Boolean(def?.isLineLike);
  const isArrow = Boolean(def?.isArrow);
  const supportsCurve = Boolean(def?.supportsCurve);
  const supportsCornerRadius = Boolean(def?.supportsCornerRadius);
  const rotDeg = Math.round((shape.rotation * 180) / Math.PI);
  const opacityPct = Math.round(shape.opacity * 100);

  return (
    /* Outer fixed wrapper stays clear of Field Controls & deck */
    <aside
      aria-label="Shape properties inspector"
      className="fixed left-3 top-[104px] sm:left-4 sm:top-[108px] z-30 flex w-[min(20rem,calc(100vw-24px))] max-h-[calc(100vh-220px)] min-[1366px]:max-h-[calc(100vh-370px)] min-[1680px]:max-h-[calc(100vh-220px)] flex-col"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="hud-paper-sheet hud-paper-curl flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[4px] p-3">
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />

        {/* Pinned Header */}
        <div className="relative z-10 flex shrink-0 items-center justify-between gap-1 border-b border-[#7E6544]/55 pb-2">
          <div className="min-w-0">
            <h2 className="truncate font-hud-heading text-sm leading-tight text-[#2B2118]">
              {title}
            </h2>
            <p className="font-hud-data text-[11px] font-bold text-[#574433]">
              {shape.locked
                ? 'Locked on board'
                : `${shape.width.toFixed(1)} × ${shape.height.toFixed(1)} u`}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={() => undo()}
              title="Undo Shape Change"
              aria-label="Undo shape change"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={() => redo()}
              title="Redo Shape Change"
              aria-label="Redo shape change"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => toggleShapeLock(shape.id)}
              aria-pressed={shape.locked}
              title={shape.locked ? 'Unlock shape' : 'Lock shape'}
              aria-label={shape.locked ? 'Unlock shape' : 'Lock shape'}
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              {shape.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => duplicateShape(shape.id, bounds)}
              title="Duplicate shape"
              aria-label="Duplicate shape"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={shape.locked}
              onClick={() => deleteShape(shape.id)}
              title={shape.locked ? 'Unlock before deleting' : 'Delete shape (Delete)'}
              aria-label="Delete shape"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] text-[#8E2F25]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => selectShape(null)}
              title="Deselect shape (Esc)"
              aria-label="Close shape properties"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Scrollable Property Controls */}
        <div className="relative z-10 mt-2 flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-1 font-hud-data text-xs text-[#2B2118]">
          {statusMessage && (
            <p className="rounded-[2px] border border-[#8E2F25] bg-[#F5D6CE] px-2 py-1 text-[11px] font-bold text-[#5A1B15]">
              {statusMessage}
            </p>
          )}

          {/* Independent Color Section: Fill Color, Background Color, Border Color */}
          <div className="flex flex-col gap-2.5 border-b border-dashed border-[#7E6544]/50 pb-2.5">
            <ShapeColorControl
              label="Fill Color"
              value={shape.fillColor}
              fallbackPickerHex="#C9A46A"
              allowTransparent
              disabled={shape.locked}
              unsupportedNote={
                supportsFill ? undefined : 'Outline-only shape'
              }
              onChange={(fillColor) => updateShapeStyle(shape.id, { fillColor })}
            />

            <ShapeColorControl
              label="Background Color"
              value={shape.backgroundColor}
              fallbackPickerHex="#D8C49A"
              allowTransparent
              disabled={shape.locked}
              unsupportedNote={
                supportsBackground
                  ? undefined
                  : 'N/A (single surface)'
              }
              onChange={(backgroundColor) =>
                updateShapeStyle(shape.id, { backgroundColor })
              }
            />

            <ShapeColorControl
              label="Border Color"
              value={shape.strokeColor}
              fallbackPickerHex="#EADBB8"
              allowTransparent={supportsFill}
              transparentLabel="None"
              disabled={shape.locked}
              onChange={(strokeColor) =>
                updateShapeStyle(shape.id, { strokeColor })
              }
            />
          </div>

          {/* Border Width & Opacity */}
          <div
            className={[
              'grid grid-cols-2 gap-2',
              shape.locked ? 'opacity-50 pointer-events-none' : '',
            ].join(' ')}
          >
            <label className="flex flex-col gap-1 font-bold">
              <span>Border Width ({Math.round(shape.strokeWidth * 100)})</span>
              <input
                type="range"
                min={MIN_SHAPE_STROKE_WIDTH}
                max={MAX_SHAPE_STROKE_WIDTH}
                step={0.01}
                value={shape.strokeWidth}
                onChange={(e) =>
                  updateShapeStyle(shape.id, { strokeWidth: Number(e.target.value) })
                }
                className="accent-[#2B2118]"
              />
            </label>
            <label className="flex flex-col gap-1 font-bold">
              <span>Opacity ({opacityPct}%)</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={shape.opacity}
                onChange={(e) =>
                  updateShapeStyle(shape.id, { opacity: Number(e.target.value) })
                }
                className="accent-[#2B2118]"
              />
            </label>
          </div>

          {/* Line & Arrow Specific Controls */}
          {isLineLike && (
            <div
              className={[
                'flex flex-col gap-2 border-t border-dashed border-[#7E6544]/50 pt-2',
                shape.locked ? 'opacity-50 pointer-events-none' : '',
              ].join(' ')}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold">Line Style</span>
                <div className="flex items-center gap-1">
                  {(['solid', 'dashed', 'dotted'] as const).map((dash) => (
                    <button
                      key={dash}
                      type="button"
                      aria-pressed={shape.strokeDash === dash}
                      onClick={() => updateShapeStyle(shape.id, { strokeDash: dash })}
                      className="hud-key rounded-[2px] px-1.5 py-0.5 text-[11px] font-bold capitalize"
                    >
                      {dash}
                    </button>
                  ))}
                  {isArrow && (
                    <button
                      type="button"
                      onClick={() => flipShapeDirection(shape.id)}
                      title="Flip direction"
                      aria-label="Flip arrow direction"
                      className="hud-key flex h-6 w-6 items-center justify-center rounded-[2px]"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              {isArrow && (
                <label className="flex flex-col gap-1 font-bold">
                  <span>Arrowhead Scale ({shape.arrowheadScale.toFixed(1)}×)</span>
                  <input
                    type="range"
                    min={0.6}
                    max={2.0}
                    step={0.1}
                    value={shape.arrowheadScale}
                    onChange={(e) =>
                      updateShapeStyle(shape.id, {
                        arrowheadScale: Number(e.target.value),
                      })
                    }
                    className="accent-[#2B2118]"
                  />
                </label>
              )}

              {supportsCurve && (
                <label className="flex flex-col gap-1 font-bold">
                  <span>Curve Bend ({Math.round(shape.curveAmount * 100)}%)</span>
                  <input
                    type="range"
                    min={-0.6}
                    max={0.6}
                    step={0.05}
                    value={shape.curveAmount}
                    onChange={(e) =>
                      updateShapeStyle(shape.id, {
                        curveAmount: Number(e.target.value),
                      })
                    }
                    className="accent-[#2B2118]"
                  />
                </label>
              )}
            </div>
          )}

          {/* Corner Radius for Rounded Rectangle / Speech Bubble */}
          {supportsCornerRadius && (
            <label
              className={[
                'flex flex-col gap-1 font-bold',
                shape.locked ? 'opacity-50 pointer-events-none' : '',
              ].join(' ')}
            >
              <span>Corner Roundness ({Math.round(shape.cornerRadiusRatio * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={0.45}
                step={0.03}
                value={shape.cornerRadiusRatio}
                onChange={(e) =>
                  updateShapeStyle(shape.id, {
                    cornerRadiusRatio: Number(e.target.value),
                  })
                }
                className="accent-[#2B2118]"
              />
            </label>
          )}

          {/* Width, Height, Aspect Lock & Rotation */}
          <div
            className={[
              'flex flex-col gap-2 border-t border-dashed border-[#7E6544]/50 pt-2',
              shape.locked ? 'opacity-50 pointer-events-none' : '',
            ].join(' ')}
          >
            <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-1.5">
              <label className="flex flex-col gap-0.5 font-bold">
                <span>Width (u)</span>
                <input
                  type="number"
                  min={MIN_SHAPE_EXTENT}
                  max={MAX_SHAPE_EXTENT}
                  step={0.1}
                  value={Number(shape.width.toFixed(2))}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateShapeStyle(shape.id, { width: val }, bounds);
                    }
                  }}
                  className="rounded-[2px] border border-[#2B2118] bg-[#EADBB8] px-1.5 py-1 text-xs font-bold text-[#2B2118]"
                />
              </label>

              <button
                type="button"
                aria-pressed={shape.lockAspect}
                onClick={() =>
                  updateShapeStyle(shape.id, { lockAspect: !shape.lockAspect })
                }
                title={shape.lockAspect ? 'Aspect ratio locked' : 'Lock aspect ratio'}
                aria-label="Toggle lock aspect ratio"
                className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>

              <label className="flex flex-col gap-0.5 font-bold">
                <span>Height (u)</span>
                <input
                  type="number"
                  min={MIN_SHAPE_EXTENT}
                  max={MAX_SHAPE_EXTENT}
                  step={0.1}
                  value={Number(shape.height.toFixed(2))}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateShapeStyle(shape.id, { height: val }, bounds);
                    }
                  }}
                  className="rounded-[2px] border border-[#2B2118] bg-[#EADBB8] px-1.5 py-1 text-xs font-bold text-[#2B2118]"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="flex flex-1 flex-col gap-1 font-bold">
                <span>Rotation ({rotDeg}°)</span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={5}
                  value={rotDeg}
                  onChange={(e) => {
                    const rad = (Number(e.target.value) * Math.PI) / 180;
                    updateShapeStyle(shape.id, { rotation: rad });
                  }}
                  className="accent-[#2B2118]"
                />
              </label>
              <button
                type="button"
                onClick={() => updateShapeStyle(shape.id, { rotation: 0 })}
                title="Reset rotation to 0°"
                aria-label="Reset rotation"
                className="hud-key mt-3 flex h-7 items-center gap-1 rounded-[2px] px-2 text-[11px] font-bold"
              >
                <RotateCcw className="h-3 w-3" />
                <span>0°</span>
              </button>
            </div>
          </div>

          {/* Shared Layer Order Controls */}
          <div className="flex items-center justify-between border-t border-dashed border-[#7E6544]/50 pt-2">
            <span className="font-bold">Layer Order</span>
            <LayerOrderButtons kind="shape" id={shape.id} compact />
          </div>
        </div>
      </div>
    </aside>
  );
}
