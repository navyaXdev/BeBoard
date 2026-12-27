import { useEffect, useState } from 'react';
import { Minus, Moon, Plus, Redo2, RotateCcw, SlidersHorizontal, Sun, Undo2, X } from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useDrawingMaterialsStore } from '../../store/useDrawingMaterialsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useThemeStore } from '../../store/useThemeStore';
import {
  BOARD_PRESETS,
  BOARD_TYPE_OPTIONS,
  MAX_BOARD_HEIGHT,
  MAX_BOARD_WIDTH,
  MIN_BOARD_HEIGHT,
  MIN_BOARD_WIDTH,
  clampNumber,
  getBoardDimensions,
} from '../../types/board';
import { APP_THEME_OPTIONS } from '../../types/theme';

export function SizePanel() {
  const isOpen = useBoardStore((s) => s.isSizePanelOpen);
  const setSizePanelOpen = useBoardStore((s) => s.setSizePanelOpen);
  const bounds = useBoardStore((s) => s.bounds);
  const boardType = useBoardStore((s) => s.boardType);
  const pastCount = useBoardStore((s) => s.past.length);
  const futureCount = useBoardStore((s) => s.future.length);

  const setDimensions = useBoardStore((s) => s.setDimensions);
  const setBoardType = useBoardStore((s) => s.setBoardType);
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const applyPreset = useBoardStore((s) => s.applyPreset);
  const resetBoardSize = useBoardStore((s) => s.resetBoardSize);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);

  const { width, height } = getBoardDimensions(bounds);

  const [draftW, setDraftW] = useState(String(width));
  const [draftH, setDraftH] = useState(String(height));

  useEffect(() => {
    setDraftW(String(width));
    setDraftH(String(height));
  }, [width, height]);

  useEffect(() => {
    if (isOpen) {
      useLayerHistoryStore.getState().setLayersPanelOpen(false);
    }
  }, [isOpen]);

  const activePreset = BOARD_PRESETS.find(
    (p) => p.width === width && p.height === height
  );

  const commitInputs = (nextW?: number, nextH?: number) => {
    const parsedW = nextW ?? Number(draftW);
    const parsedH = nextH ?? Number(draftH);
    const finalW = Number.isFinite(parsedW)
      ? clampNumber(Math.round(parsedW), MIN_BOARD_WIDTH, MAX_BOARD_WIDTH)
      : width;
    const finalH = Number.isFinite(parsedH)
      ? clampNumber(Math.round(parsedH), MIN_BOARD_HEIGHT, MAX_BOARD_HEIGHT)
      : height;
    setDraftW(String(finalW));
    setDraftH(String(finalH));
    setDimensions(finalW, finalH);
  };

  const tabIndex = isOpen ? 0 : -1;

  return (
    <aside
      aria-label="Board dimensions clipboard"
      aria-hidden={!isOpen}
      className={[
        'hud-panel-slide fixed right-3 top-3 sm:right-4 sm:top-4 z-30 w-[min(21.5rem,calc(100vw-1.5rem))]',
        isOpen
          ? 'pointer-events-auto translate-x-0 opacity-100'
          : 'pointer-events-none translate-x-[calc(100%+1.5rem)] opacity-0',
      ].join(' ')}
    >
      {/* Leather clipboard backing board with brass rivets */}
      <div className="hud-leather-deck relative rounded-[4px] p-2 pt-4">
        {/* Top brass clipboard clamp */}
        <div
          aria-hidden="true"
          className="hud-brass-label absolute left-1/2 -top-2 z-20 flex h-5 w-24 -translate-x-1/2 items-center justify-between rounded-[2px] px-2"
        >
          <span className="hud-brass-rivet" />
          <span className="font-hud-heading text-xs leading-none tracking-[0.12em] text-[var(--hud-ink)]">
            FILE
          </span>
          <span className="hud-brass-rivet" />
        </div>

        {/* Manila paper case sheet resting on the clipboard */}
        <div className="hud-paper-sheet hud-paper-curl max-h-[calc(100vh-6.5rem)] overflow-y-auto rounded-[2px] p-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-[10px] border-b border-[var(--hud-paper-border)]/60 pb-3">
            <div>
              <h2 className="font-hud-heading text-base leading-tight text-[var(--hud-ink)]">
                Board Dimensions
              </h2>
              <p className="mt-1 font-hud-data text-[14px] font-bold text-[var(--hud-ink-soft)]">
                <span className="text-[var(--hud-red)]">
                  {activePreset ? activePreset.label : 'Custom'}
                </span>{' '}
                · {width} × {height} u
              </p>
            </div>
            <button
              type="button"
              tabIndex={tabIndex}
              onClick={() => setSizePanelOpen(false)}
              aria-label="Close board dimensions panel"
              className="hud-paper-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px] text-[var(--hud-ink)]"
            >
              <X className="h-[20px] w-[20px]" />
            </button>
          </div>

          {/* Board Type Selector (Green Chalkboard / White Magnetic Board) */}
          <div className="mt-3.5" role="group" aria-label="Board surface type">
            <div className="mb-2 font-hud-data text-[14px] font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
              Board Surface
            </div>
            <div className="grid grid-cols-2 gap-[10px]">
              {BOARD_TYPE_OPTIONS.map((option) => {
                const isSelected = boardType === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    tabIndex={tabIndex}
                    aria-label={option.label}
                    aria-pressed={isSelected}
                    data-beboard-board-type={option.id}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setBoardType(option.id);
                    }}
                    className={[
                      'hud-paper-key relative flex min-h-[44px] flex-col items-start rounded-[2px] px-2.5 py-2 text-left',
                      isSelected
                        ? 'border-[var(--hud-red)] shadow-[var(--hud-shadow-card-selected)]'
                        : 'shadow-[var(--hud-shadow-card)]',
                    ].join(' ')}
                  >
                    <div
                      aria-hidden="true"
                      className="mb-1.5 h-6 w-full rounded-[2px]"
                      style={{
                        backgroundColor: option.swatchBg,
                        border: `2px solid ${option.swatchBorder}`,
                        backgroundImage: `linear-gradient(to right, ${option.gridHintColor} 1px, transparent 1px), linear-gradient(to bottom, ${option.gridHintColor} 1px, transparent 1px)`,
                        backgroundSize: '8px 8px',
                      }}
                    />
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="font-hud-heading text-[12px] leading-tight text-[var(--hud-ink)]">
                        {option.id === 'chalkboard' ? 'Chalkboard' : 'Whiteboard'}
                      </span>
                      {isSelected && (
                        <span className="rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-red)]/10 px-1 py-0.5 font-hud-data text-[10px] font-bold leading-none text-[var(--hud-red)]">
                          SET
                        </span>
                      )}
                    </div>
                    <span className="mt-0.5 font-hud-data text-[11px] font-semibold leading-tight text-[var(--hud-ink-soft)]">
                      {option.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Appearance / UI Theme Selector (Light / Dark) — independent of board surface */}
          <div className="mt-4 border-t border-dashed border-[var(--hud-paper-stitch)]/65 pt-3.5" role="group" aria-label="Application UI theme">
            <div className="mb-2 font-hud-data text-[14px] font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
              UI Theme
            </div>
            <div className="grid grid-cols-2 gap-[10px]">
              {APP_THEME_OPTIONS.map((option) => {
                const isSelected = theme === option.id;
                const Icon = option.id === 'light' ? Sun : Moon;
                return (
                  <button
                    key={option.id}
                    type="button"
                    tabIndex={tabIndex}
                    aria-label={option.label}
                    aria-pressed={isSelected}
                    data-beboard-theme-option={option.id}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      setTheme(option.id);
                    }}
                    className={[
                      'hud-paper-key relative flex min-h-[44px] flex-col items-start rounded-[2px] px-2.5 py-2 text-left',
                      isSelected
                        ? 'border-[var(--hud-red)] shadow-[var(--hud-shadow-card-selected)]'
                        : 'shadow-[var(--hud-shadow-card)]',
                    ].join(' ')}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5 font-hud-heading text-[12px] leading-tight text-[var(--hud-ink)]">
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{option.id === 'light' ? 'Light' : 'Dark'}</span>
                      </span>
                      {isSelected && (
                        <span className="rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-red)]/12 px-1 py-0.5 font-hud-data text-[10px] font-bold leading-none text-[var(--hud-red)]">
                          SET
                        </span>
                      )}
                    </div>
                    <span className="mt-0.5 font-hud-data text-[11px] font-semibold leading-tight text-[var(--hud-ink-soft)]">
                      {option.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Drawing Materials Settings Entry */}
          <div className="mt-4 border-t border-dashed border-[var(--hud-paper-stitch)]/65 pt-3.5">
            <div className="mb-2 font-hud-data text-[14px] font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
              Drawing Materials
            </div>
            <button
              type="button"
              tabIndex={tabIndex}
              data-beboard-open-drawing-materials="true"
              onClick={(e) => {
                e.currentTarget.blur();
                useDrawingMaterialsStore.getState().openDialog(boardType);
              }}
              className="hud-paper-key flex min-h-[44px] w-full items-center justify-between gap-2 rounded-[2px] px-3 py-2 text-left shadow-[var(--hud-shadow-card)]"
            >
              <span className="flex items-center gap-2 font-hud-heading text-[12px] uppercase tracking-wider text-[var(--hud-ink)]">
                <SlidersHorizontal className="h-4 w-4 text-[var(--hud-red)]" aria-hidden="true" />
                <span>Customize Chalk &amp; Marker</span>
              </span>
              <span className="font-hud-data text-[11px] font-bold text-[var(--hud-ink-soft)]">
                Open
              </span>
            </button>
          </div>

          {/* Stacked Index-Card Presets */}
          <div className="mt-4 border-t border-dashed border-[var(--hud-paper-stitch)]/65 pt-3.5">
            <div className="mb-2 font-hud-data text-[14px] font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
              Index Presets
            </div>
            <div className="grid grid-cols-2 gap-[10px]">
              {BOARD_PRESETS.map((preset) => {
                const isSelected = activePreset?.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    tabIndex={tabIndex}
                    aria-pressed={isSelected}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      applyPreset(preset.id);
                    }}
                    className={[
                      'hud-paper-key relative flex min-h-[44px] flex-col items-start rounded-[2px] px-3 py-2 text-left',
                      isSelected
                        ? 'border-[var(--hud-red)] shadow-[var(--hud-shadow-card-selected)]'
                        : 'shadow-[var(--hud-shadow-card)]',
                    ].join(' ')}
                  >
                    <div className="flex w-full items-center justify-between gap-[10px]">
                      <span className="font-hud-heading text-[14px] leading-none text-[var(--hud-ink)]">
                        {preset.label}
                      </span>
                      {isSelected && (
                        <span className="rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-red)]/10 px-1.5 py-0.5 font-hud-data text-[12px] font-bold leading-none text-[var(--hud-red)]">
                          SET
                        </span>
                      )}
                    </div>
                    <span className="mt-1 font-hud-data text-[14px] font-bold text-[var(--hud-ink-soft)]">
                      {preset.width} × {preset.height} u
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Width & Height Inputs */}
          <div className="mt-4 space-y-[10px] border-t border-dashed border-[var(--hud-paper-border)]/65 pt-3.5">
            <div className="font-hud-data text-[14px] font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
              Custom Size (1u Snap)
            </div>

            {/* Width */}
            <div className="flex items-center justify-between gap-[10px] font-hud-data">
              <label
                htmlFor="board-width-input"
                className="text-[14px] font-bold text-[var(--hud-ink)]"
              >
                Width ({MIN_BOARD_WIDTH}–{MAX_BOARD_WIDTH})
              </label>
              <div className="flex items-center gap-[10px]">
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width - 1, height)}
                  disabled={width <= MIN_BOARD_WIDTH}
                  className="hud-paper-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px]"
                  aria-label="Decrease width"
                >
                  <Minus className="h-[18px] w-[18px]" />
                </button>
                <input
                  id="board-width-input"
                  type="number"
                  tabIndex={tabIndex}
                  min={MIN_BOARD_WIDTH}
                  max={MAX_BOARD_WIDTH}
                  step={1}
                  value={draftW}
                  onChange={(e) => setDraftW(e.target.value)}
                  onBlur={() => commitInputs()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitInputs();
                      e.currentTarget.blur();
                    }
                  }}
                  className="min-h-[44px] w-14 rounded-[2px] border border-[var(--hud-paper-border)] bg-[var(--hud-input-bg)] px-1.5 py-1 text-center font-hud-data text-[14px] font-bold text-[var(--hud-ink)] shadow-[inset_0_1px_3px_rgba(43,33,24,0.22)] focus:border-[var(--hud-red)] focus:outline-2 focus:outline-[var(--hud-brass)]"
                />
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width + 1, height)}
                  disabled={width >= MAX_BOARD_WIDTH}
                  className="hud-paper-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px]"
                  aria-label="Increase width"
                >
                  <Plus className="h-[18px] w-[18px]" />
                </button>
              </div>
            </div>

            {/* Height */}
            <div className="flex items-center justify-between gap-[10px] font-hud-data">
              <label
                htmlFor="board-height-input"
                className="text-[14px] font-bold text-[var(--hud-ink)]"
              >
                Height ({MIN_BOARD_HEIGHT}–{MAX_BOARD_HEIGHT})
              </label>
              <div className="flex items-center gap-[10px]">
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width, height - 1)}
                  disabled={height <= MIN_BOARD_HEIGHT}
                  className="hud-paper-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px]"
                  aria-label="Decrease height"
                >
                  <Minus className="h-[18px] w-[18px]" />
                </button>
                <input
                  id="board-height-input"
                  type="number"
                  tabIndex={tabIndex}
                  min={MIN_BOARD_HEIGHT}
                  max={MAX_BOARD_HEIGHT}
                  step={1}
                  value={draftH}
                  onChange={(e) => setDraftH(e.target.value)}
                  onBlur={() => commitInputs()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitInputs();
                      e.currentTarget.blur();
                    }
                  }}
                  className="min-h-[44px] w-14 rounded-[2px] border border-[var(--hud-paper-border)] bg-[var(--hud-input-bg)] px-1.5 py-1 text-center font-hud-data text-[14px] font-bold text-[var(--hud-ink)] shadow-[inset_0_1px_3px_rgba(43,33,24,0.22)] focus:border-[var(--hud-red)] focus:outline-2 focus:outline-[var(--hud-brass)]"
                />
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width, height + 1)}
                  disabled={height >= MAX_BOARD_HEIGHT}
                  className="hud-paper-key flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[2px]"
                  aria-label="Increase height"
                >
                  <Plus className="h-[18px] w-[18px]" />
                </button>
              </div>
            </div>
          </div>

          {/* Anchored World Bounds Ledger */}
          <div className="mt-4 rounded-[2px] border border-[var(--hud-paper-border)] bg-[var(--hud-surface-recessed)]/80 p-3 shadow-[inset_0_1px_3px_rgba(43,33,24,0.18)] font-hud-data">
            <div className="mb-1.5 flex items-center justify-between text-[14px] font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
              <span>World Bounds</span>
              <span className="text-[var(--hud-red)]">Anchored</span>
            </div>
            <div className="grid grid-cols-2 gap-x-[10px] gap-y-1 text-[14px] font-bold text-[var(--hud-ink)]">
              <div>L: {bounds.left.toFixed(1)}</div>
              <div>R: {bounds.right.toFixed(1)}</div>
              <div>T: {bounds.top.toFixed(1)}</div>
              <div>B: {bounds.bottom.toFixed(1)}</div>
            </div>
          </div>

          {/* Footer Actions: Undo / Redo / Default */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-[10px] border-t border-[var(--hud-paper-border)]/60 pt-3.5">
            <div className="flex items-center gap-[10px]">
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={undo}
                disabled={pastCount === 0}
                className="hud-paper-key flex min-h-[44px] items-center gap-1.5 rounded-[2px] px-[12px] font-hud-heading text-[14px] leading-none"
                aria-label="Undo size change"
              >
                <Undo2 className="h-[18px] w-[18px]" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={redo}
                disabled={futureCount === 0}
                className="hud-paper-key flex min-h-[44px] items-center gap-1.5 rounded-[2px] px-[12px] font-hud-heading text-[14px] leading-none"
                aria-label="Redo size change"
              >
                <Redo2 className="h-[18px] w-[18px]" />
                <span>Redo</span>
              </button>
            </div>

            <button
              type="button"
              tabIndex={tabIndex}
              onClick={resetBoardSize}
              className="hud-paper-key flex min-h-[44px] items-center gap-1.5 rounded-[2px] border-[var(--hud-red)] px-[12px] font-hud-heading text-[14px] leading-none text-[var(--hud-red)]"
              aria-label="Reset board size to 16 by 9"
            >
              <RotateCcw className="h-[18px] w-[18px]" />
              <span>16×9</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
