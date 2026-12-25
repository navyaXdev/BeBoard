import { useEffect, useId, useRef } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';

interface ConfirmDeleteDialogProps {
  isOpen: boolean;
  zIndexClass?: 'z-50' | 'z-[60]';
  heading: string;
  itemLabel?: string | null;
  itemMeta?: string | null;
  description: string;
  confirmLabel?: string;
  confirmAriaLabel: string;
  cancelLabel?: string;
  cancelAriaLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Shared aged-manila-paper delete confirmation dialog with focus trapping,
 * safe initial focus on Cancel, Escape-to-cancel, and backdrop click protection.
 */
export function ConfirmDeleteDialog({
  isOpen,
  zIndexClass = 'z-50',
  heading,
  itemLabel,
  itemMeta,
  description,
  confirmLabel = 'Delete',
  confirmAriaLabel,
  cancelLabel = 'Cancel',
  cancelAriaLabel = 'Cancel delete',
  onCancel,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  const headingId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!isOpen) return;
    const prevActive = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      cancelBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onCancelRef.current();
        window.requestAnimationFrame(() => {
          prevActive?.focus?.();
        });
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-black/55 p-4`}
      onPointerDown={(e) => {
        // Clicking outside must never accidentally confirm or dismiss deletion
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descId}
        className="hud-paper-sheet hud-paper-curl relative w-[min(26rem,calc(100vw-24px))] rounded-[4px] p-5 sm:p-6"
      >
        {/* Inner stitched frame & four brass corner rivets */}
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[5px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-2.5 top-2.5" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-2.5 top-2.5" />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-2.5 bottom-2.5" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-2.5 bottom-2.5" />

        <div className="relative flex flex-col gap-4">
          {/* Header with restrained stamped-red warning badge */}
          <div className="flex items-start gap-3">
            <div
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#5A1B15]/70 bg-[#8E2F25]/12 text-[#8E2F25] shadow-[inset_0_1px_0_rgba(255,250,238,0.55)]"
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <h2
                id={headingId}
                className="font-hud-heading text-base leading-snug text-[var(--hud-ink)]"
              >
                {heading}
              </h2>
              <p
                id={descId}
                className="mt-1 font-hud-data text-[15px] leading-snug text-[var(--hud-ink-soft)]"
              >
                {description}
              </p>
            </div>
          </div>

          {/* Recessed cream case-file target readout */}
          {itemLabel && (
            <div className="rounded-[3px] border border-[#8A6F4D]/65 bg-[#EADBB8]/75 px-3 py-2 shadow-[inset_0_1px_2px_rgba(43,33,24,0.12)]">
              <p className="break-words font-hud-data text-sm font-bold leading-snug text-[var(--hud-ink)]">
                {itemLabel}
              </p>
              {itemMeta && (
                <p className="mt-0.5 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                  {itemMeta}
                </p>
              )}
            </div>
          )}

          {/* Subtle dashed rule + distinct accessible actions */}
          <div className="flex flex-col-reverse gap-2.5 border-t border-dashed border-[#8A6F4D]/70 pt-3.5 sm:flex-row sm:items-center sm:justify-end">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onCancel}
              aria-label={cancelAriaLabel}
              className="hud-key flex min-h-[44px] w-full items-center justify-center rounded-[3px] px-4 font-hud-heading text-xs leading-none sm:w-auto sm:min-w-[6.5rem]"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              aria-label={confirmAriaLabel}
              className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[3px] border border-[#5A1B15] bg-[#8E2F25] px-4 font-hud-heading text-xs leading-none text-[#EADBB8] shadow-[0_2.5px_0_#4F1711,0_4px_6px_rgba(43,33,24,0.28),inset_0_1px_0_rgba(255,235,220,0.22)] transition-transform duration-100 hover:-translate-y-0.5 hover:bg-[#A0352A] active:translate-y-0.5 active:shadow-[0_0.5px_0_#4F1711] focus-visible:outline-2 focus-visible:outline-[#2B2118] focus-visible:outline-offset-2 sm:w-auto sm:min-w-[7.5rem]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
