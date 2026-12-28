import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Eraser,
  MousePointer,
  PenTool,
  Pencil,
  Redo2,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useDrawingMaterialsStore } from '../../store/useDrawingMaterialsStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { deleteBoardSelection } from '../../utils/groupOperations';
import { useViewerStore } from '../../store/useViewerStore';
import {
  type DrawingInteractionMode,
  MAX_ERASER_THICKNESS,
  MAX_STROKE_THICKNESS,
  MIN_ERASER_THICKNESS,
  MIN_STROKE_THICKNESS,
  clampEraserThickness,
  computeEraserPreviewDiameterPx,
} from '../../types/drawing';
import {
  computeColorContrastRatio,
  getAnnotationMaterialConfig,
  isLowContrastOnBoard,
} from '../../utils/annotationMaterialConfig';
import { normalizeHexColor } from '../../utils/noteColors';
import { LayerOrderButtons } from './LayerOrderButtons';

const MODE_BUTTONS: ReadonlyArray<{
  id: DrawingInteractionMode;
  label: string;
  Icon: typeof PenTool;
}> = [
  { id: 'select', label: 'Select', Icon: MousePointer },
  { id: 'pen', label: 'Pen', Icon: PenTool },
  { id: 'sketch', label: 'Sketch', Icon: Pencil },
  { id: 'eraser', label: 'Eraser', Icon: Eraser },
];

export function DrawingPanel() {
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const isDrawOpen = useDrawingsStore((s) => s.isDrawOpen);
  const interactionMode = useDrawingsStore((s) => s.interactionMode);
  const selectedStrokeId = useDrawingsStore((s) => s.selectedStrokeId);
  const strokes = useDrawingsStore((s) => s.strokes);
  const byBoardPrefs = useDrawingsStore((s) => s.byBoardPrefs);
  const eraserThickness = useDrawingsStore((s) => s.eraserThickness);
  const recentColors = useDrawingsStore((s) => s.recentColors);
  const canUndo = useDrawingsStore((s) => s.past.length > 0);
  const canRedo = useDrawingsStore((s) => s.future.length > 0);
  const statusMessage = useDrawingsStore((s) => s.statusMessage);

  const setInteractionMode = useDrawingsStore((s) => s.setInteractionMode);
  const closeDrawPanel = useDrawingsStore((s) => s.closeDrawPanel);
  const updateToolSettings = useDrawingsStore((s) => s.updateToolSettings);
  const setEraserThickness = useDrawingsStore((s) => s.setEraserThickness);
  const updateSelectedStroke = useDrawingsStore((s) => s.updateSelectedStroke);
  const duplicateStroke = useDrawingsStore((s) => s.duplicateStroke);
  const undo = useDrawingsStore((s) => s.undo);
  const redo = useDrawingsStore((s) => s.redo);
  const bounds = useBoardStore((s) => s.bounds);
  const boardType = useBoardStore((s) => s.boardType);

  const boardCfg = getAnnotationMaterialConfig(boardType);
  const toolLabels = boardCfg.toolLabels;
  const boardPrefs = byBoardPrefs[boardType];
  const boardSwatches = boardCfg.palette;

  const selectedStroke = selectedStrokeId
    ? strokes.find((st) => st.id === selectedStrokeId) ?? null
    : null;

  const activeToolKind =
    selectedStroke?.tool ?? (interactionMode === 'sketch' ? 'sketch' : 'pen');
  const activeSettings =
    selectedStroke
      ? {
          color: selectedStroke.color,
          thickness: selectedStroke.thickness,
          opacity: selectedStroke.opacity,
          smoothing: selectedStroke.smoothing,
          pressureSensitive: selectedStroke.pressureSensitive,
        }
      : activeToolKind === 'sketch'
        ? boardPrefs.sketchSettings
        : boardPrefs.penSettings;

  const [hexDraft, setHexDraft] = useState(activeSettings.color);
  const [hexError, setHexError] = useState<string | null>(null);
  const [eraserDraft, setEraserDraft] = useState(() => eraserThickness.toFixed(2));
  const [eraserInputFocused, setEraserInputFocused] = useState(false);

  useEffect(() => {
    setHexDraft(activeSettings.color);
    setHexError(null);
  }, [activeSettings.color]);

  useEffect(() => {
    if (!eraserInputFocused) {
      setEraserDraft(eraserThickness.toFixed(2));
    }
  }, [eraserThickness, eraserInputFocused]);

  if (!isDrawOpen || isViewerOpen) return null;

  const handleEraserDraftChange = (raw: string) => {
    setEraserDraft(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_ERASER_THICKNESS &&
      parsed <= MAX_ERASER_THICKNESS
    ) {
      setEraserThickness(parsed);
    }
  };

  const commitEraserDraft = () => {
    setEraserInputFocused(false);
    const trimmed = eraserDraft.trim();
    if (!trimmed) {
      setEraserDraft(eraserThickness.toFixed(2));
      return;
    }
    const parsed = Number(trimmed);
    const nextValue = clampEraserThickness(parsed, eraserThickness);
    setEraserThickness(nextValue);
    setEraserDraft(nextValue.toFixed(2));
  };

  const applyColor = (nextHex: string) => {
    const norm = normalizeHexColor(nextHex);
    if (!norm) return;
    if (selectedStroke) {
      updateSelectedStroke(selectedStroke.id, { color: norm });
    } else {
      updateToolSettings(activeToolKind, { color: norm }, boardType);
    }
  };

  const applyBrushPatch = (
    patch: Partial<{
      thickness: number;
      opacity: number;
      smoothing: number;
      pressureSensitive: boolean;
    }>
  ) => {
    if (selectedStroke) {
      updateSelectedStroke(selectedStroke.id, patch);
    } else {
      updateToolSettings(activeToolKind, patch, boardType);
    }
  };

  const handleHexChange = (raw: string) => {
    setHexDraft(raw);
    if (hexError) setHexError(null);
    const cleaned = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
      const norm = normalizeHexColor(cleaned);
      if (norm && norm !== activeSettings.color) {
        applyColor(norm);
      }
    }
  };

  const commitHex = () => {
    const norm = normalizeHexColor(hexDraft.trim());
    if (!norm) {
      setHexError('Invalid HEX (#RGB or #RRGGBB)');
      return;
    }
    setHexError(null);
    setHexDraft(norm);
    if (norm !== activeSettings.color) applyColor(norm);
  };

  const strokeWidthPx = Math.max(2, Math.min(26, Math.round(activeSettings.thickness * 70)));
  const eraserPreviewPx = computeEraserPreviewDiameterPx(eraserThickness, 8, 84);
  const showEraserControls = interactionMode === 'eraser' && !selectedStroke;
  const hasModeHintPill = interactionMode !== 'select';

  return (
    <aside
      aria-label="Drawing toolbar and properties"
      className={`fixed left-3 top-[102px] sm:left-4 sm:top-[108px] z-30 flex w-[min(21.5rem,calc(100vw-24px))] flex-col ${
        hasModeHintPill
          ? 'max-h-[calc(100dvh-268px)] min-[1040px]:max-h-[calc(100dvh-248px)]'
          : 'max-h-[calc(100dvh-232px)] min-[1040px]:max-h-[calc(100dvh-212px)]'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="hud-paper-sheet hud-paper-curl flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[4px] p-3.5">
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />

        {/* Pinned Header */}
        <div className="relative z-10 flex shrink-0 items-center justify-between gap-2.5 border-b border-[var(--hud-paper-border)]/55 pb-2.5">
          <div className="min-w-0 space-y-0.5">
            <h2 className="truncate font-hud-heading text-sm leading-tight text-[var(--hud-ink)]">
              Drawing Studio
            </h2>
            <p className="truncate font-hud-data text-[11px] font-bold leading-snug text-[var(--hud-ink-soft)]">
              {selectedStroke
                ? `Selected ${toolLabels[selectedStroke.tool]}`
                : `${interactionMode === 'select' ? 'Select' : interactionMode === 'eraser' ? 'Eraser' : toolLabels[interactionMode]} · ${strokes.length} stroke${strokes.length === 1 ? '' : 's'}`}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={() => undo()}
              title="Undo drawing action"
              aria-label="Undo drawing"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={() => redo()}
              title="Redo drawing action"
              aria-label="Redo drawing"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => closeDrawPanel()}
              title="Close Drawing Studio (Esc)"
              aria-label="Close drawing studio"
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Tool Switcher Row */}
        <div
          role="group"
          aria-label="Drawing tools"
          className="relative z-10 mt-2.5 grid shrink-0 grid-cols-4 gap-1.5"
        >
          {MODE_BUTTONS.map(({ id, label, Icon }) => {
            const active = interactionMode === id;
            const displayLabel =
              id === 'pen' || id === 'sketch' ? toolLabels[id] : label;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                data-beboard-draw-tool={id}
                onClick={() => setInteractionMode(id)}
                className={`hud-key flex h-11 flex-col items-center justify-center gap-1 rounded-[2px] px-1 py-1 text-[10px] font-bold leading-none ${
                  active ? 'ring-1 ring-[var(--hud-focus-ring)]/75' : ''
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{displayLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Properties Body */}
        <div className="hud-thin-scroll relative z-10 mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden overscroll-contain pb-1 pr-1 font-hud-data text-xs text-[var(--hud-ink)]">
          {statusMessage && (
            <p className="rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-danger-bg)] px-2.5 py-1.5 text-[11px] font-bold leading-snug text-[var(--hud-red-ink)]">
              {statusMessage}
            </p>
          )}

          {showEraserControls ? (
            <section
              aria-label="Eraser properties"
              className="flex flex-col gap-3"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="beboard-eraser-size-input" className="font-bold">
                    Eraser Size
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="beboard-eraser-size-input"
                      type="number"
                      aria-label="Eraser thickness value"
                      min={MIN_ERASER_THICKNESS}
                      max={MAX_ERASER_THICKNESS}
                      step="any"
                      value={eraserDraft}
                      onFocus={() => setEraserInputFocused(true)}
                      onChange={(e) => handleEraserDraftChange(e.target.value)}
                      onBlur={commitEraserDraft}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        }
                      }}
                      className="h-7 w-[72px] rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-2 text-right font-hud-data text-xs font-bold text-[var(--hud-ink)] focus:outline-none focus:ring-1 focus:ring-[var(--hud-focus-ring)]"
                    />
                    <span className="text-[11px] font-bold text-[var(--hud-ink-soft)]">u</span>
                  </div>
                </div>

                <input
                  type="range"
                  aria-label="Eraser thickness slider"
                  min={MIN_ERASER_THICKNESS}
                  max={MAX_ERASER_THICKNESS}
                  step={0.05}
                  value={eraserThickness}
                  onChange={(e) => setEraserThickness(Number(e.target.value))}
                  className="w-full cursor-pointer accent-[#2B2118]"
                />

                <div className="flex items-center justify-between text-[10px] font-bold text-[var(--hud-ink-soft)]">
                  <span>{MIN_ERASER_THICKNESS.toFixed(1)}u</span>
                  <span className="text-[var(--hud-ink)]">
                    {eraserThickness.toFixed(2)}u (radius {(eraserThickness * 0.5).toFixed(2)}u)
                  </span>
                  <span>{MAX_ERASER_THICKNESS.toFixed(1)}u</span>
                </div>
              </div>

              {/* Live Eraser Footprint Preview */}
              <div className="flex flex-col items-center gap-2 rounded-[3px] border border-[var(--hud-paper-border)]/55 bg-[#18382B] px-3 py-2.5">
                <div className="flex h-[96px] w-full items-center justify-center">
                  <div
                    aria-label="Eraser hit area preview"
                    style={{
                      width: `${eraserPreviewPx}px`,
                      height: `${eraserPreviewPx}px`,
                    }}
                    className="shrink-0 rounded-full border-2 border-[#E05A47] bg-[#F2F0E6]/20 transition-[width,height] duration-75"
                  />
                </div>
                <span className="text-center text-[10px] font-bold leading-snug text-[var(--hud-active-fg)]">
                  Live Hit Footprint: {eraserThickness.toFixed(2)}u diameter
                </span>
              </div>

              <p className="rounded-[2px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-key-bg)]/65 px-2.5 py-2 text-[11px] font-semibold leading-relaxed text-[var(--hud-ink-soft)]">
                Drag over {toolLabels.pen} or {toolLabels.sketch} strokes to erase partially or completely. Notes, photos, PDFs, text boxes, shapes, and arrows remain safe.
              </p>
            </section>
          ) : (
            <section
              aria-label={`${toolLabels[activeToolKind]} properties`}
              className="flex flex-col gap-2.5"
            >
              {/* Live Stroke Preview */}
              <div
                style={{ backgroundColor: boardCfg.surfaceHex }}
                className="flex flex-col gap-1 rounded-[3px] border border-[var(--hud-paper-border)]/55 p-2"
              >
                <div
                  style={{
                    color: boardType === 'whiteboard' ? '#1B1F24' : '#F2F0E6',
                  }}
                  className="flex items-center justify-between text-[10px] font-bold"
                >
                  <span>
                    {selectedStroke
                      ? `Editing ${toolLabels[activeToolKind]}`
                      : `${toolLabels[activeToolKind]} Preview`}
                  </span>
                  <span>
                    {activeSettings.thickness.toFixed(3)}u · {Math.round(activeSettings.opacity * 100)}%
                  </span>
                </div>
                <svg
                  viewBox="0 0 240 44"
                  className="h-11 w-full"
                  aria-label="Live stroke preview"
                >
                  <path
                    d="M 16 28 Q 68 6, 120 24 T 224 18"
                    fill="none"
                    stroke={activeSettings.color}
                    strokeWidth={strokeWidthPx}
                    strokeOpacity={activeSettings.opacity}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={
                      boardType === 'chalkboard' && activeToolKind === 'sketch'
                        ? '10 1.5 5 1 14 1.5'
                        : undefined
                    }
                  />
                </svg>
              </div>

              {/* Color Swatches + Native Picker + HEX Input */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between font-bold">
                  <span>Color</span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--hud-ink-soft)]">
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: activeSettings.color }}
                      className="inline-block h-3.5 w-3.5 rounded-[2px] border border-[var(--hud-ink)]"
                    />
                    <span>{activeSettings.color}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {boardSwatches.map((sw) => {
                    const active = activeSettings.color === sw.hex;
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        onClick={() => applyColor(sw.hex)}
                        title={sw.label}
                        aria-label={`Color ${sw.label}`}
                        aria-pressed={active}
                        style={{ backgroundColor: sw.hex }}
                        className={[
                          'h-5 w-5 rounded-full border border-[var(--hud-ink)]',
                          active ? 'ring-2 ring-[var(--hud-focus-ring)] ring-offset-1' : '',
                        ].join(' ')}
                      />
                    );
                  })}

                  <label
                    title="Custom color picker"
                    aria-label="Custom color picker"
                    className="relative flex h-5 w-5 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] text-[10px] font-bold"
                  >
                    +
                    <input
                      type="color"
                      aria-label="Pick custom stroke color"
                      value={activeSettings.color}
                      onChange={(e) => applyColor(e.target.value)}
                      className="absolute inset-0 cursor-pointer opacity-0"
                    />
                  </label>
                </div>

                {recentColors.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 text-[10px] font-bold text-[var(--hud-ink-soft)]">
                      Recent:
                    </span>
                    {recentColors.map((rc) => {
                      const lowContrast = isLowContrastOnBoard(rc, boardType, 3.0);
                      const ratio = computeColorContrastRatio(rc, boardCfg.surfaceHex);
                      return (
                        <button
                          key={`rc-${rc}`}
                          type="button"
                          onClick={() => applyColor(rc)}
                          title={
                            lowContrast
                              ? `${rc} (Low contrast ${ratio.toFixed(1)}:1 on ${boardType})`
                              : rc
                          }
                          aria-label={
                            lowContrast
                              ? `Recent color ${rc}, low contrast ${ratio.toFixed(1)} to 1 on current board`
                              : `Recent color ${rc}`
                          }
                          data-low-contrast={lowContrast ? 'true' : undefined}
                          style={{ backgroundColor: rc }}
                          className={[
                            'relative flex h-4 w-4 items-center justify-center rounded-full',
                            lowContrast
                              ? 'border border-dashed border-[var(--hud-red)]'
                              : 'border border-[var(--hud-ink)]',
                            activeSettings.color === rc
                              ? 'ring-2 ring-[var(--hud-focus-ring)] ring-offset-1'
                              : '',
                          ].join(' ')}
                        >
                          {lowContrast && (
                            <AlertTriangle
                              aria-hidden="true"
                              className="h-2.5 w-2.5 rounded-full bg-[var(--hud-paper)] text-[var(--hud-red)]"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    aria-label="Stroke HEX color"
                    value={hexDraft}
                    onChange={(e) => handleHexChange(e.target.value)}
                    onBlur={commitHex}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitHex();
                      }
                    }}
                    placeholder="#F2F0E6"
                    className="min-w-0 flex-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 text-xs font-bold uppercase text-[var(--hud-ink)]"
                  />
                  <button
                    type="button"
                    onClick={commitHex}
                    className="hud-key rounded-[2px] px-2 py-0.5 text-[11px] font-bold"
                  >
                    Set
                  </button>
                </div>
                {hexError && (
                  <span className="text-[10px] font-bold text-[var(--hud-red)]">
                    {hexError}
                  </span>
                )}
              </div>

              {/* Thickness Slider + Numeric Input */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 font-bold">
                  <span>Thickness</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      aria-label="Stroke thickness value"
                      min={MIN_STROKE_THICKNESS}
                      max={MAX_STROKE_THICKNESS}
                      step={0.005}
                      value={Number(activeSettings.thickness.toFixed(3))}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) applyBrushPatch({ thickness: v });
                      }}
                      className="w-16 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 text-right text-xs font-bold text-[var(--hud-ink)]"
                    />
                    <span className="text-[10px] font-bold text-[var(--hud-ink-soft)]">u</span>
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="Stroke thickness slider"
                  min={MIN_STROKE_THICKNESS}
                  max={MAX_STROKE_THICKNESS}
                  step={0.005}
                  value={activeSettings.thickness}
                  onChange={(e) =>
                    applyBrushPatch({ thickness: Number(e.target.value) })
                  }
                  className="accent-[#2B2118]"
                />
              </div>

              {/* Opacity Slider */}
              <label className="flex flex-col gap-1 font-bold">
                <span>Opacity ({Math.round(activeSettings.opacity * 100)}%)</span>
                <input
                  type="range"
                  aria-label="Stroke opacity"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={activeSettings.opacity}
                  onChange={(e) =>
                    applyBrushPatch({ opacity: Number(e.target.value) })
                  }
                  className="accent-[#2B2118]"
                />
              </label>

              {/* Smoothing + Pressure sensitivity (especially useful for Sketch & Stylus) */}
              <div className="flex flex-col gap-1.5 border-t border-dashed border-[var(--hud-paper-border)]/40 pt-2">
                <label className="flex flex-col gap-1 font-bold">
                  <span>
                    Smoothing ({Math.round(activeSettings.smoothing * 100)}%)
                  </span>
                  <input
                    type="range"
                    aria-label="Stroke smoothing"
                    min={0}
                    max={1}
                    step={0.05}
                    value={activeSettings.smoothing}
                    onChange={(e) =>
                      applyBrushPatch({ smoothing: Number(e.target.value) })
                    }
                    className="accent-[#2B2118]"
                  />
                </label>

                <button
                  type="button"
                  aria-pressed={activeSettings.pressureSensitive}
                  onClick={() =>
                    applyBrushPatch({
                      pressureSensitive: !activeSettings.pressureSensitive,
                    })
                  }
                  className="hud-key flex h-7 items-center justify-between rounded-[2px] px-2 text-[11px] font-bold"
                >
                  <span>Stylus / Pointer Pressure</span>
                  <span>{activeSettings.pressureSensitive ? 'ON' : 'OFF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    useDrawingMaterialsStore.getState().openDialog(boardType)
                  }
                  className="hud-key flex h-7 items-center justify-between rounded-[2px] px-2 text-[11px] font-bold"
                >
                  <span className="flex items-center gap-1.5">
                    <SlidersHorizontal className="h-3 w-3 text-[var(--hud-red)]" aria-hidden="true" />
                    <span>Drawing Materials</span>
                  </span>
                  <span className="text-[var(--hud-ink-soft)]">Tune</span>
                </button>
              </div>
            </section>
          )}

          {/* Selected Stroke Contextual Actions + Shared Layer Order */}
          {selectedStroke && (
            <section
              aria-label="Selected stroke actions"
              className="flex flex-col gap-2 border-t border-dashed border-[var(--hud-paper-border)]/55 pt-2"
            >
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => duplicateStroke(selectedStroke.id, bounds)}
                  className="hud-key flex h-7 flex-1 items-center justify-center gap-1 rounded-[2px] px-2 text-[11px] font-bold"
                >
                  <Copy className="h-3 w-3" />
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  onClick={() => deleteBoardSelection([{ kind: 'annotation', id: selectedStroke.id }])}
                  className="hud-key flex h-7 flex-1 items-center justify-center gap-1 rounded-[2px] px-2 text-[11px] font-bold text-[var(--hud-red)]"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Delete</span>
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="font-bold">Layer Order</span>
                <LayerOrderButtons kind="annotation" id={selectedStroke.id} compact />
              </div>
            </section>
          )}
        </div>
      </div>
    </aside>
  );
}
