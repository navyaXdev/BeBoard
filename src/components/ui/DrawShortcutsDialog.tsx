import { useEffect, useRef } from 'react';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { DRAW_SHORTCUTS_REFERENCE } from '../../utils/drawShortcuts';
import { CloseIcon } from './DrawIcons';

/**
 * Accessible keyboard shortcuts dialog (`?`) listing Draw Dock tools, gestures,
 * Alt+Digit camera presets, and board controls.
 */
export function DrawShortcutsDialog() {
  const isOpen = useDrawingsStore((s) => s.isShortcutsDialogOpen);
  const isDockOpen = useDrawingsStore((s) => s.isDockOpen);
  const setOpen = useDrawingsStore((s) => s.setShortcutsDialogOpen);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    return () => {
      prevFocus?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const groups: ReadonlyArray<{ id: 'tools' | 'actions' | 'camera' | 'navigation'; title: string }> = [
    { id: 'tools', title: 'Draw Dock Tools (Dock Open)' },
    { id: 'actions', title: 'Selection, Editing & Style' },
    { id: 'camera', title: 'Camera Views' },
    { id: 'navigation', title: 'Board Navigation' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
      onPointerDown={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="draw-shortcuts-title"
        onPointerDown={(e) => e.stopPropagation()}
        className="hud-paper-sheet hud-paper-curl relative flex max-h-[calc(100vh-24px)] w-[min(36rem,calc(100vw-24px))] flex-col overflow-hidden rounded-[4px] p-4 shadow-[0_18px_40px_rgba(0,0,0,0.75)]"
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />

        <div className="relative flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hud-paper-border)]/55 pb-2.5">
          <div>
            <h2
              id="draw-shortcuts-title"
              className="font-hud-heading text-base tracking-[0.08em] text-[var(--hud-ink)]"
            >
              Shortcuts & Controls
            </h2>
            <p className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
              Draw Dock is currently {isDockOpen ? 'OPEN' : 'CLOSED'}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close shortcuts dialog"
            className="hud-key flex h-11 w-11 items-center justify-center rounded-[2px]"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="relative min-h-0 flex-1 space-y-3 overflow-y-auto pt-3 pr-1">
          {groups.map((grp) => {
            const entries = DRAW_SHORTCUTS_REFERENCE.filter(
              (item) => item.group === grp.id
            );
            return (
              <div key={grp.id}>
                <h3 className="mb-1.5 font-hud-data text-xs font-bold uppercase tracking-[0.14em] text-[var(--hud-ink-soft)]">
                  {grp.title}
                </h3>
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-[2px] border border-[var(--hud-paper-border)]/35 bg-[var(--hud-paper-top)]/55 px-2 py-1"
                    >
                      <span className="font-hud-data text-xs font-semibold text-[var(--hud-ink)]">
                        {entry.label}
                      </span>
                      <kbd className="shrink-0 rounded-[2px] border border-[var(--hud-ink)]/45 bg-[#EADBB8] px-1.5 py-0.5 font-hud-data text-[11px] font-bold text-[var(--hud-ink)]">
                        {entry.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
