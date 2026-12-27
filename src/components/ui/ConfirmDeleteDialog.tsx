import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';

interface ConfirmDeleteDialogProps {
  isOpen: boolean;
  zIndexClass?: 'z-50' | 'z-[60]';
  heading: string;
  itemLabel?: string | null;
  itemMeta?: string | null;
  description: string;
  /** Optional permanent/high-consequence warning note rendered only when applicable. */
  warningText?: string | null;
  /** 'warning' for permanent deletions, 'trash' for recoverable removals. */
  iconVariant?: 'warning' | 'trash';
  confirmLabel?: string;
  confirmPendingLabel?: string;
  confirmAriaLabel: string;
  cancelLabel?: string;
  cancelAriaLabel?: string;
  onCancel: () => void;
  onConfirm: () => void | Promise<unknown>;
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  );
}

/**
 * Shared aged-manila-paper delete confirmation dialog with:
 * - alertdialog ARIA semantics & linked title/description
 * - safe initial focus on Cancel & focus restoration on close
 * - strict Tab / Shift+Tab focus trap
 * - Escape-to-cancel (no global capture-phase Enter handler)
 * - backdrop click protection (never confirms or dismisses accidentally)
 * - single-flight duplicate-click protection with pending state
 */
export function ConfirmDeleteDialog({
  isOpen,
  zIndexClass = 'z-50',
  heading,
  itemLabel,
  itemMeta,
  description,
  warningText,
  iconVariant = 'warning',
  confirmLabel = 'Delete',
  confirmPendingLabel = 'Deleting...',
  confirmAriaLabel,
  cancelLabel = 'Cancel',
  cancelAriaLabel = 'Cancel delete',
  onCancel,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  const headingId = useId();
  const descId = useId();
  const warningId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const prevActiveRef = useRef<HTMLElement | null>(null);
  const confirmLockedRef = useRef(false);
  const mountedRef = useRef(true);
  const onCancelRef = useRef(onCancel);
  const onConfirmRef = useRef(onConfirm);

  onCancelRef.current = onCancel;
  onConfirmRef.current = onConfirm;

  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const restorePreviousFocus = useCallback(() => {
    const prev = prevActiveRef.current;
    prevActiveRef.current = null;
    if (prev && prev.isConnected && typeof prev.focus === 'function') {
      window.requestAnimationFrame(() => {
        prev.focus();
      });
    }
  }, []);

  const handleCancel = useCallback(() => {
    if (confirmLockedRef.current) return;
    onCancelRef.current();
    restorePreviousFocus();
  }, [restorePreviousFocus]);

  const handleConfirm = useCallback(() => {
    if (confirmLockedRef.current) return;
    confirmLockedRef.current = true;
    setIsSubmitting(true);

    let result: void | Promise<unknown>;
    try {
      result = onConfirmRef.current();
    } catch {
      confirmLockedRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
      return;
    }

    if (isPromiseLike(result)) {
      void result.finally(() => {
        confirmLockedRef.current = false;
        if (mountedRef.current) setIsSubmitting(false);
      });
    } else {
      // Synchronous delete closes the dialog via store update; unlock only if still mounted
      confirmLockedRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      confirmLockedRef.current = false;
      setIsSubmitting(false);
      return;
    }

    prevActiveRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      cancelBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        handleCancel();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusable.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        const insideDialog = active !== null && dialogRef.current.contains(active);

        if (!insideDialog) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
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
  }, [isOpen, handleCancel]);

  if (!isOpen) return null;

  const describedBy = warningText ? `${descId} ${warningId}` : descId;
  const Icon = iconVariant === 'trash' ? Trash2 : AlertTriangle;

  return (
    <div
      data-beboard-delete-backdrop="true"
      className={`fixed inset-0 ${zIndexClass} flex items-center justify-center bg-[var(--hud-overlay-backdrop)] p-3 sm:p-4`}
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
        aria-describedby={describedBy}
        aria-busy={isSubmitting}
        data-beboard-delete-dialog="true"
        className="hud-paper-sheet hud-paper-curl relative max-h-[calc(100dvh-24px)] w-[min(26.5rem,calc(100vw-24px))] overflow-y-auto overflow-x-hidden rounded-[4px] p-5 sm:p-6"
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

        <div className="relative flex min-w-0 flex-col gap-4">
          {/* 1. Icon + 2. Title + 3. Concise Description */}
          <div className="flex min-w-0 items-start gap-3">
            <div
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--hud-red-border)]/65 bg-[var(--hud-red)]/12 text-[var(--hud-red)] shadow-[inset_0_1px_0_rgba(255,250,238,0.55)]"
            >
              <Icon className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <h2
                id={headingId}
                className="break-words font-hud-heading text-base leading-snug text-[var(--hud-ink)]"
              >
                {heading}
              </h2>
              <p
                id={descId}
                className="mt-1 break-words font-hud-data text-[15px] leading-snug text-[var(--hud-ink-soft)]"
              >
                {description}
              </p>
            </div>
          </div>

          {/* Target item dossier readout (wraps long filenames safely at 375px) */}
          {itemLabel && (
            <div className="min-w-0 rounded-[3px] border border-[var(--hud-paper-stitch)]/65 bg-[var(--hud-key-bg)]/80 px-3 py-2.5 shadow-[inset_0_1px_2px_rgba(43,33,24,0.12)]">
              <p className="break-words [overflow-wrap:anywhere] font-hud-data text-sm font-bold leading-snug text-[var(--hud-ink)]">
                {itemLabel}
              </p>
              {itemMeta && (
                <p className="mt-0.5 break-words font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                  {itemMeta}
                </p>
              )}
            </div>
          )}

          {/* 4. Additional warning callout ONLY for permanent / high-consequence deletions */}
          {warningText && (
            <div
              id={warningId}
              className="flex min-w-0 items-start gap-2 rounded-[3px] border border-[var(--hud-red)]/45 bg-[var(--hud-red)]/8 px-3 py-2 text-[var(--hud-red-ink)]"
            >
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--hud-red)]"
              />
              <p className="min-w-0 flex-1 break-words font-hud-data text-xs font-bold leading-snug">
                {warningText}
              </p>
            </div>
          )}

          {/* 5. Clearly separated Cancel and Delete actions */}
          <div className="flex flex-col-reverse gap-2.5 border-t border-dashed border-[var(--hud-paper-stitch)]/70 pt-3.5 sm:flex-row sm:items-center sm:justify-end">
            <button
              ref={cancelBtnRef}
              type="button"
              disabled={isSubmitting}
              onClick={handleCancel}
              aria-label={cancelAriaLabel}
              className="hud-key flex min-h-[44px] w-full items-center justify-center rounded-[3px] px-4 font-hud-heading text-xs leading-none sm:w-auto sm:min-w-[6.75rem]"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleConfirm}
              aria-label={confirmAriaLabel}
              className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[3px] border border-[var(--hud-red-border)] bg-[var(--hud-red)] px-4 font-hud-heading text-xs leading-none text-[var(--hud-red-fg)] shadow-[0_2.5px_0_#4F1711,0_4px_6px_rgba(43,33,24,0.28),inset_0_1px_0_rgba(255,235,220,0.22)] transition-transform duration-100 hover:-translate-y-0.5 hover:bg-[var(--hud-red-hover)] active:translate-y-0.5 active:shadow-[0_0.5px_0_#4F1711] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-65 disabled:shadow-none disabled:hover:translate-y-0 disabled:hover:bg-[var(--hud-red)] sm:w-auto sm:min-w-[7.75rem]"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{isSubmitting ? confirmPendingLabel : confirmLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
