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
    <aside className="fixed right-4 top-4 z-30 w-72 rounded-2xl border border-emerald-500/20 bg-zinc-950/90 p-4 shadow-[0_16px_48px_rgba(0,0,0,0.75)] backdrop-blur-md">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-300">
            Board Dimensions
          </h2>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            {activePreset ? activePreset.label : 'Custom'} · {width} × {height} u
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSizePanelOpen(false)}
          title="Close panel"
          className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800/80 hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Presets */}
      <div className="mt-3.5">
        <div className="mb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
          Presets
        </div>
        <div className="grid grid-cols-2 gap-2">
          {BOARD_PRESETS.map((preset) => {
            const isSelected = activePreset?.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  applyPreset(preset.id);
                }}
                className={[
                  'flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-all',
                  isSelected
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-emerald-500/30 hover:bg-zinc-900',
                ].join(' ')}
              >
                <span className="text-xs font-semibold">{preset.label}</span>
                <span className="mt-0.5 font-mono text-[11px] text-zinc-400">
                  {preset.width} × {preset.height}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Width & Height Inputs */}
      <div className="mt-4 space-y-3">
        <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
          Custom Size (1u Snap)
        </div>

        {/* Width */}
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="board-width-input"
            className="text-xs text-zinc-300"
          >
            Width <span className="text-[10px] text-zinc-500">({MIN_BOARD_WIDTH}–{MAX_BOARD_WIDTH})</span>
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => commitInputs(width - 1, height)}
              disabled={width <= MIN_BOARD_WIDTH}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:border-emerald-500/40 disabled:opacity-35"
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
              className="w-16 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-center font-mono text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => commitInputs(width + 1, height)}
              disabled={width >= MAX_BOARD_WIDTH}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:border-emerald-500/40 disabled:opacity-35"
              title="Increase width"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Height */}
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="board-height-input"
            className="text-xs text-zinc-300"
          >
            Height <span className="text-[10px] text-zinc-500">({MIN_BOARD_HEIGHT}–{MAX_BOARD_HEIGHT})</span>
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => commitInputs(width, height - 1)}
              disabled={height <= MIN_BOARD_HEIGHT}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:border-emerald-500/40 disabled:opacity-35"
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
              className="w-16 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-center font-mono text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => commitInputs(width, height + 1)}
              disabled={height >= MAX_BOARD_HEIGHT}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:border-emerald-500/40 disabled:opacity-35"
              title="Increase height"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Anchored World Bounds Readout */}
      <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-400">
          <span>World Bounds</span>
          <span className="text-emerald-400/80">Anchored</span>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] text-zinc-300">
          <div>L: {bounds.left.toFixed(1)}</div>
          <div>R: {bounds.right.toFixed(1)}</div>
          <div>T: {bounds.top.toFixed(1)}</div>
          <div>B: {bounds.bottom.toFixed(1)}</div>
        </div>
      </div>

      {/* Footer Actions: Undo / Redo / Default */}
      <div className="mt-4 flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={undo}
            disabled={pastCount === 0}
            className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:border-emerald-500/40 disabled:opacity-35"
            title="Undo resize"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={futureCount === 0}
            className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:border-emerald-500/40 disabled:opacity-35"
            title="Redo resize"
          >
            <Redo2 className="h-3.5 w-3.5" />
            <span>Redo</span>
          </button>
        </div>

        <button
          type="button"
          onClick={resetBoardSize}
          className="flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-300 transition-colors hover:bg-emerald-500/20"
          title="Reset board to 16 × 9"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>16×9</span>
        </button>
      </div>
    </aside>
  );
}
