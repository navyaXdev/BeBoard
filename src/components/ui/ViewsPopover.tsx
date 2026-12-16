import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useCameraStore } from '../../store/useCameraStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { CAMERA_PRESETS, MOUSE_MODES } from '../../types/camera';

interface ViewsPopoverProps {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  deckRef: React.RefObject<HTMLElement | null>;
}

export function ViewsPopover({ anchorRef, deckRef }: ViewsPopoverProps) {
  const isOpen = useCameraStore((s) => s.isViewsOpen);
  const setViewsOpen = useCameraStore((s) => s.setViewsOpen);
  const activePreset = useCameraStore((s) => s.activePreset);
  const selectPreset = useCameraStore((s) => s.selectPreset);
  const mouseMode = useCameraStore((s) => s.mouseMode);
  const setMouseMode = useCameraStore((s) => s.setMouseMode);
  const isDockOpen = useDrawingsStore((s) => s.isDockOpen);

  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; bottom: number } | null>(null);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }

    const updatePosition = () => {
      if (!popoverRef.current) return;
      const popWidth = popoverRef.current.offsetWidth;
      const margin = 12;

      const anchorRect = anchorRef.current?.getBoundingClientRect();
      const deckRect = deckRef.current?.getBoundingClientRect();

      const idealLeft = anchorRect
        ? anchorRect.left + anchorRect.width / 2 - popWidth / 2
        : window.innerWidth / 2 - popWidth / 2;

      const clampedLeft = Math.max(
        margin,
        Math.min(window.innerWidth - popWidth - margin, idealLeft)
      );

      const deckTop = deckRect ? deckRect.top : window.innerHeight - 96;
      const bottom = Math.max(margin, window.innerHeight - deckTop + 12);

      setCoords({ left: clampedLeft, bottom });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [isOpen, anchorRef, deckRef]);

  // Close on Escape or click outside (excluding the Views trigger button)
  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setViewsOpen(false);
        anchorRef.current?.focus();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      setViewsOpen(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [isOpen, setViewsOpen, anchorRef]);

  if (!isOpen) return null;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Camera views and mouse mode"
      style={
        coords
          ? { left: `${coords.left}px`, bottom: `${coords.bottom}px` }
          : { left: '12px', bottom: '104px', visibility: 'hidden' }
      }
      className="hud-paper-sheet hud-paper-curl fixed z-40 w-[min(21.5rem,calc(100vw-24px))] max-h-[calc(100vh-148px)] overflow-y-auto rounded-[4px] p-4"
    >
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />
      <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
      <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />

      {/* Header */}
      <div className="flex items-center justify-between gap-[10px] border-b border-[var(--hud-paper-border)]/55 pb-2.5">
        <span className="font-hud-heading text-sm leading-none text-[var(--hud-ink)]">
          Camera Views
        </span>
        <button
          type="button"
          onClick={() => {
            setViewsOpen(false);
            anchorRef.current?.focus();
          }}
          aria-label="Close camera views menu"
          className="hud-key flex h-[40px] w-[40px] items-center justify-center rounded-[2px]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* 6 Camera Preset Keys */}
      <div className="mt-3">
        <div className="mb-2 font-hud-data text-xs font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
          {isDockOpen ? 'Presets (Alt+1–6)' : 'Presets (Keys 1–6)'}
        </div>
        <div className="grid grid-cols-2 gap-[8px]">
          {CAMERA_PRESETS.map((preset) => {
            const isActive = activePreset === preset.id;
            const badge = isDockOpen ? `Alt+${preset.shortcut}` : preset.shortcut;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isActive}
                aria-label={`${preset.label} view (Shortcut ${badge})`}
                onClick={() => selectPreset(preset.id)}
                className="hud-key relative flex min-h-[42px] items-center justify-between gap-2 rounded-[3px] px-3 py-1.5 text-left"
              >
                <span
                  className="font-hud-heading text-[13px] leading-none tracking-[0.06em]"
                  style={{ color: 'var(--hud-label-color)' }}
                >
                  {preset.label}
                </span>
                <kbd
                  className={[
                    'rounded-[2px] border px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none',
                    isActive
                      ? 'border-[#EADBB8]/45 bg-[#3D2F23] text-[#EADBB8]'
                      : 'border-[var(--hud-ink)]/35 bg-[var(--hud-paper)] text-[var(--hud-ink)]',
                  ].join(' ')}
                >
                  {badge}
                </kbd>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-[3px] left-3 h-[2px] w-3.5 rounded-[1px] bg-[var(--hud-red)] shadow-[0_0_0_1px_rgba(234,219,184,0.45)]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3-Way Mouse Mode Switch */}
      <div className="mt-3.5 border-t border-dashed border-[var(--hud-paper-stitch)] pt-3">
        <div className="mb-2 font-hud-data text-xs font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
          Mouse Mode
        </div>
        <div
          role="radiogroup"
          aria-label="Mouse control mode"
          className="grid grid-cols-3 gap-[8px]"
        >
          {MOUSE_MODES.map((mode) => {
            const isActive = mouseMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                aria-pressed={isActive}
                aria-label={`${mode.label} mouse mode: ${mode.description}`}
                onClick={() => setMouseMode(mode.id)}
                className="hud-key relative flex min-h-[42px] items-center justify-center rounded-[3px] px-2 py-1.5"
              >
                <span
                  className="font-hud-heading text-[13px] leading-none tracking-[0.06em]"
                  style={{ color: 'var(--hud-label-color)' }}
                >
                  {mode.label}
                </span>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-[3px] left-1/2 h-[2px] w-3.5 -translate-x-1/2 rounded-[1px] bg-[var(--hud-red)] shadow-[0_0_0_1px_rgba(234,219,184,0.45)]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
