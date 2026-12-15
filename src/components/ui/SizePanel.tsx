import { useEffect, useState } from 'react';
import { Minus, Plus, Redo2, RotateCcw, Undo2, X } from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import {
  BOARD_PRESETS,
  MAX_BOARD_HEIGHT,
  MAX_BOARD_WIDTH,
  MIN_BOARD_HEIGHT,
  MIN_BOARD_WIDTH,
  clampNumber,
  getBoardDimensions,
} from '../../types/board';

export function SizePanel() {
  const isOpen = useBoardStore((s) => s.isSizePanelOpen);
  const setSizePanelOpen = useBoardStore((s) => s.setSizePanelOpen);
  const bounds = useBoardStore((s) => s.bounds);
  const pastCount = useBoardStore((s) => s.past.length);
  const futureCount = useBoardStore((s) => s.future.length);

  const setDimensions = useBoardStore((s) => s.setDimensions);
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
        'hud-panel-slide fixed right-3 top-3 sm:right-4 sm:top-4 z-30 w-[min(18rem,calc(100vw-1.5rem))]',
        isOpen
          ? 'pointer-events-auto translate-x-0 opacity-100'
          : 'pointer-events-none translate-x-[calc(100%+1.5rem)] opacity-0',
      ].join(' ')}
    >
      {/* Leather clipboard backing board with brass rivets */}
      <div className="hud-leather-deck relative rounded-[4px] p-1.5 pt-4">
        {/* Top brass clipboard clamp */}
        <div
          aria-hidden="true"
          className="hud-brass-label absolute left-1/2 -top-2 z-20 flex h-5 w-24 -translate-x-1/2 items-center justify-between rounded-[2px] px-2"
        >
          <span className="hud-brass-rivet" />
          <span className="font-hud-heading text-xs leading-none tracking-[0.12em] text-[#2B2118]">
            FILE
          </span>
          <span className="hud-brass-rivet" />
        </div>

        {/* Manila paper case sheet resting on the clipboard */}
        <div className="hud-paper-sheet hud-paper-curl max-h-[calc(100vh-6.25rem)] overflow-y-auto rounded-[2px] p-3.5">
          {/* Header */}
          <div className="flex items-start justify-between border-b border-[#7E6544]/60 pb-2.5">
            <div>
              <h2 className="font-hud-heading text-sm leading-tight text-[#2B2118]">
                Board Dimensions
              </h2>
              <p className="mt-0.5 font-hud-data text-xs font-bold text-[#574433]">
                <span className="text-[#8E2F25]">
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
              className="hud-paper-key rounded-[2px] p-1.5 text-[#2B2118]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Stacked Index-Card Presets */}
          <div className="mt-3">
            <div className="mb-1.5 font-hud-data text-xs font-bold uppercase tracking-wider text-[#574433]">
              Index Presets
            </div>
            <div className="grid grid-cols-2 gap-2">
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
                      'hud-paper-key relative flex flex-col items-start rounded-[2px] px-2.5 py-2 text-left',
                      isSelected
                        ? 'border-[#8E2F25] shadow-[0_3px_0_#8E2F25,0_4px_8px_rgba(43,33,24,0.28),inset_0_3px_0_#8E2F25]'
                        : 'shadow-[0_3px_0_#A98E62,0_5px_0_-1px_#CBB78E,0_6px_8px_rgba(43,33,24,0.25),inset_0_3px_0_#B08D57]',
                    ].join(' ')}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="font-hud-heading text-xs leading-none text-[#2B2118]">
                        {preset.label}
                      </span>
                      {isSelected && (
                        <span className="rounded-[2px] border border-[#8E2F25] bg-[#8E2F25]/10 px-1 py-0.5 font-hud-data text-xs font-bold leading-none text-[#8E2F25]">
                          SET
                        </span>
                      )}
                    </div>
                    <span className="mt-1 font-hud-data text-xs font-bold text-[#574433]">
                      {preset.width} × {preset.height} u
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Width & Height Inputs */}
          <div className="mt-3.5 space-y-2.5 border-t border-dashed border-[#7E6544]/65 pt-3">
            <div className="font-hud-data text-xs font-bold uppercase tracking-wider text-[#574433]">
              Custom Size (1u Snap)
            </div>

            {/* Width */}
            <div className="flex items-center justify-between gap-2 font-hud-data">
              <label
                htmlFor="board-width-input"
                className="text-xs font-bold text-[#2B2118]"
              >
                Width ({MIN_BOARD_WIDTH}–{MAX_BOARD_WIDTH})
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width - 1, height)}
                  disabled={width <= MIN_BOARD_WIDTH}
                  className="hud-paper-key rounded-[2px] p-1.5"
                  aria-label="Decrease width"
                >
                  <Minus className="h-3.5 w-3.5" />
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
                  className="w-14 rounded-[2px] border border-[#7E6544] bg-[#EFE3C7] px-1.5 py-1 text-center font-hud-data text-sm font-bold text-[#2B2118] shadow-[inset_0_1px_3px_rgba(43,33,24,0.22)] focus:border-[#8E2F25] focus:outline-2 focus:outline-[#B08D57]"
                />
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width + 1, height)}
                  disabled={width >= MAX_BOARD_WIDTH}
                  className="hud-paper-key rounded-[2px] p-1.5"
                  aria-label="Increase width"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Height */}
            <div className="flex items-center justify-between gap-2 font-hud-data">
              <label
                htmlFor="board-height-input"
                className="text-xs font-bold text-[#2B2118]"
              >
                Height ({MIN_BOARD_HEIGHT}–{MAX_BOARD_HEIGHT})
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width, height - 1)}
                  disabled={height <= MIN_BOARD_HEIGHT}
                  className="hud-paper-key rounded-[2px] p-1.5"
                  aria-label="Decrease height"
                >
                  <Minus className="h-3.5 w-3.5" />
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
                  className="w-14 rounded-[2px] border border-[#7E6544] bg-[#EFE3C7] px-1.5 py-1 text-center font-hud-data text-sm font-bold text-[#2B2118] shadow-[inset_0_1px_3px_rgba(43,33,24,0.22)] focus:border-[#8E2F25] focus:outline-2 focus:outline-[#B08D57]"
                />
                <button
                  type="button"
                  tabIndex={tabIndex}
                  onClick={() => commitInputs(width, height + 1)}
                  disabled={height >= MAX_BOARD_HEIGHT}
                  className="hud-paper-key rounded-[2px] p-1.5"
                  aria-label="Increase height"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Anchored World Bounds Ledger */}
          <div className="mt-3.5 rounded-[2px] border border-[#7E6544] bg-[#CEB88B]/80 p-2.5 shadow-[inset_0_1px_3px_rgba(43,33,24,0.18)] font-hud-data">
            <div className="mb-1 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[#574433]">
              <span>World Bounds</span>
              <span className="text-[#8E2F25]">Anchored</span>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs font-bold text-[#2B2118]">
              <div>L: {bounds.left.toFixed(1)}</div>
              <div>R: {bounds.right.toFixed(1)}</div>
              <div>T: {bounds.top.toFixed(1)}</div>
              <div>B: {bounds.bottom.toFixed(1)}</div>
            </div>
          </div>

          {/* Footer Actions: Undo / Redo / Default */}
          <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[#7E6544]/60 pt-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={undo}
                disabled={pastCount === 0}
                className="hud-paper-key flex items-center gap-1 rounded-[2px] px-2.5 py-1.5 font-hud-heading text-xs leading-none"
                aria-label="Undo size change"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={redo}
                disabled={futureCount === 0}
                className="hud-paper-key flex items-center gap-1 rounded-[2px] px-2.5 py-1.5 font-hud-heading text-xs leading-none"
                aria-label="Redo size change"
              >
                <Redo2 className="h-3.5 w-3.5" />
                <span>Redo</span>
              </button>
            </div>

            <button
              type="button"
              tabIndex={tabIndex}
              onClick={resetBoardSize}
              className="hud-paper-key flex items-center gap-1 rounded-[2px] border-[#8E2F25] px-2.5 py-1.5 font-hud-heading text-xs leading-none text-[#8E2F25]"
              aria-label="Reset board size to 16 by 9"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>16×9</span>
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
