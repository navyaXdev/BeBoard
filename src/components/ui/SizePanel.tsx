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

  if (!isOpen) return null;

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

  return (
    <aside
      aria-label="Board dimensions form"
      className="case-paper fixed right-3 top-3 sm:right-4 sm:top-4 z-30 w-[min(17.5rem,calc(100vw-1.5rem))] max-h-[calc(100vh-5.25rem)] overflow-y-auto rounded-[3px] border border-[#8A714E] p-4 pt-5 shadow-[3px_6px_18px_rgba(0,0,0,0.6)]"
    >
      {/* Decorative brass/steel paper clip at top edge of the case form */}
      <svg
        aria-hidden="true"
        viewBox="0 0 36 64"
        className="pointer-events-none absolute right-10 -top-3 h-10 w-6 text-[#7A6B58] drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)]"
        fill="none"
      >
        <path
          d="M11 42V14a7 7 0 0 1 14 0v32a10 10 0 0 1-20 0V19"
          stroke="#4A4137"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <path
          d="M11 42V14a7 7 0 0 1 14 0v32a10 10 0 0 1-20 0V19"
          stroke="#B08D57"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>

      {/* Form Header */}
      <div className="flex items-start justify-between border-b border-[#8E7654]/60 pb-2.5">
        <div>
          <h2 className="font-case-heading text-sm tracking-[0.04em] text-[#2B2118]">
            Board Dimensions
          </h2>
          <p className="mt-0.5 font-case-type text-[11px] font-bold text-[#5C4938]">
            <span className="text-[#8E2F25]">
              {activePreset ? activePreset.label : 'Custom'}
            </span>{' '}
            · {width} × {height} u
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSizePanelOpen(false)}
          title="Close panel"
          aria-label="Close board dimensions panel"
          className="rounded-[2px] border border-[#8E7654]/60 bg-[#E6D7B6] p-1 text-[#2B2118] transition-colors hover:border-[#8E2F25] hover:bg-[#8E2F25] hover:text-[#F4EBD7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Index-Card Presets */}
      <div className="mt-3">
        <div className="mb-1.5 font-case-type text-[11px] font-bold uppercase tracking-wider text-[#5C4938]">
          Index Presets
        </div>
        <div className="grid grid-cols-2 gap-2">
          {BOARD_PRESETS.map((preset) => {
            const isSelected = activePreset?.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isSelected}
                onClick={(e) => {
                  e.currentTarget.blur();
                  applyPreset(preset.id);
                }}
                className={[
                  'relative flex flex-col items-start rounded-[2px] border px-2.5 py-2 text-left transition-colors font-case-type',
                  'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25]',
                  isSelected
                    ? 'border-[#8E2F25] bg-[#EFE3C6] text-[#2B2118] shadow-[inset_0_2px_0_#8E2F25]'
                    : 'border-[#9B825D] bg-[#E5D4AE] text-[#2B2118] shadow-[inset_0_2px_0_#B08D57] hover:border-[#2B2118] hover:bg-[#EDE0C2]',
                ].join(' ')}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="font-case-heading text-xs">{preset.label}</span>
                  {isSelected && (
                    <span className="rounded-[2px] border border-[#8E2F25] px-1 py-px text-[9px] font-bold uppercase tracking-wider text-[#8E2F25]">
                      Set
                    </span>
                  )}
                </div>
                <span className="mt-0.5 text-[11px] font-bold text-[#5C4938]">
                  {preset.width} × {preset.height} u
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Width & Height Inputs */}
      <div className="mt-3.5 space-y-2.5 border-t border-dashed border-[#8E7654]/60 pt-3">
        <div className="font-case-type text-[11px] font-bold uppercase tracking-wider text-[#5C4938]">
          Custom Size (1u Snap)
        </div>

        {/* Width */}
        <div className="flex items-center justify-between gap-2 font-case-type">
          <label htmlFor="board-width-input" className="text-xs font-bold text-[#2B2118]">
            Width{' '}
            <span className="text-[10px] font-normal text-[#5C4938]">
              ({MIN_BOARD_WIDTH}–{MAX_BOARD_WIDTH})
            </span>
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => commitInputs(width - 1, height)}
              disabled={width <= MIN_BOARD_WIDTH}
              className="rounded-[2px] border border-[#8E7654] bg-[#E6D7B6] p-1.5 text-[#2B2118] transition-colors hover:bg-[#EFE3C6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25] disabled:cursor-not-allowed disabled:opacity-35"
              title="Decrease width"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              id="board-width-input"
              type="number"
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
              className="w-14 rounded-[2px] border border-[#7E6647] bg-[#EFE3C6] px-1.5 py-1 text-center font-case-type text-xs font-bold text-[#2B2118] focus:border-[#8E2F25] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#8E2F25]"
            />
            <button
              type="button"
              onClick={() => commitInputs(width + 1, height)}
              disabled={width >= MAX_BOARD_WIDTH}
              className="rounded-[2px] border border-[#8E7654] bg-[#E6D7B6] p-1.5 text-[#2B2118] transition-colors hover:bg-[#EFE3C6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25] disabled:cursor-not-allowed disabled:opacity-35"
              title="Increase width"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Height */}
        <div className="flex items-center justify-between gap-2 font-case-type">
          <label htmlFor="board-height-input" className="text-xs font-bold text-[#2B2118]">
            Height{' '}
            <span className="text-[10px] font-normal text-[#5C4938]">
              ({MIN_BOARD_HEIGHT}–{MAX_BOARD_HEIGHT})
            </span>
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => commitInputs(width, height - 1)}
              disabled={height <= MIN_BOARD_HEIGHT}
              className="rounded-[2px] border border-[#8E7654] bg-[#E6D7B6] p-1.5 text-[#2B2118] transition-colors hover:bg-[#EFE3C6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25] disabled:cursor-not-allowed disabled:opacity-35"
              title="Decrease height"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              id="board-height-input"
              type="number"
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
              className="w-14 rounded-[2px] border border-[#7E6647] bg-[#EFE3C6] px-1.5 py-1 text-center font-case-type text-xs font-bold text-[#2B2118] focus:border-[#8E2F25] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#8E2F25]"
            />
            <button
              type="button"
              onClick={() => commitInputs(width, height + 1)}
              disabled={height >= MAX_BOARD_HEIGHT}
              className="rounded-[2px] border border-[#8E7654] bg-[#E6D7B6] p-1.5 text-[#2B2118] transition-colors hover:bg-[#EFE3C6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25] disabled:cursor-not-allowed disabled:opacity-35"
              title="Increase height"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Anchored World Bounds Ledger */}
      <div className="mt-3.5 rounded-[2px] border border-[#8E7654] bg-[#CEB88B]/80 p-2.5 font-case-type">
        <div className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#5C4938]">
          <span>World Bounds</span>
          <span className="text-[#8E2F25]">Anchored</span>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] font-bold text-[#2B2118]">
          <div>L: {bounds.left.toFixed(1)}</div>
          <div>R: {bounds.right.toFixed(1)}</div>
          <div>T: {bounds.top.toFixed(1)}</div>
          <div>B: {bounds.bottom.toFixed(1)}</div>
        </div>
      </div>

      {/* Footer Actions: Undo / Redo / Default */}
      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[#8E7654]/60 pt-3 font-case-type">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={undo}
            disabled={pastCount === 0}
            className="flex items-center gap-1 rounded-[2px] border border-[#8E7654] bg-[#E6D7B6] px-2 py-1.5 text-xs font-bold text-[#2B2118] transition-colors hover:bg-[#EFE3C6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25] disabled:cursor-not-allowed disabled:border-[#A48F6E] disabled:bg-[#CBB68A] disabled:text-[#6E5942] disabled:opacity-45"
            title="Undo resize"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={futureCount === 0}
            className="flex items-center gap-1 rounded-[2px] border border-[#8E7654] bg-[#E6D7B6] px-2 py-1.5 text-xs font-bold text-[#2B2118] transition-colors hover:bg-[#EFE3C6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25] disabled:cursor-not-allowed disabled:border-[#A48F6E] disabled:bg-[#CBB68A] disabled:text-[#6E5942] disabled:opacity-45"
            title="Redo resize"
          >
            <Redo2 className="h-3.5 w-3.5" />
            <span>Redo</span>
          </button>
        </div>

        <button
          type="button"
          onClick={resetBoardSize}
          className="flex items-center gap-1 rounded-[2px] border border-[#8E2F25] bg-[#8E2F25]/10 px-2 py-1.5 text-xs font-bold text-[#8E2F25] transition-colors hover:bg-[#8E2F25] hover:text-[#F4EBD7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8E2F25]"
          title="Reset board to 16 × 9"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>16×9</span>
        </button>
      </div>
    </aside>
  );
}
