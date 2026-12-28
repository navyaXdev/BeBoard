import { useEffect, useId, useRef, useState } from 'react';
import { Pencil, X } from 'lucide-react';
import {
  CASE_DESC_MAX_CHARS,
  CASE_NAME_MAX_CHARS,
  type CaseMutationResult,
  type CaseRecord,
} from '../../types/case';

interface RenameCaseDialogProps {
  target: CaseRecord | null;
  onCancel: () => void;
  onSave: (id: string, name: string, description: string) => CaseMutationResult;
}

export function RenameCaseDialog({
  target,
  onCancel,
  onSave,
}: RenameCaseDialogProps) {
  const headingId = useId();
  const nameId = useId();
  const descId = useId();
  const errId = useId();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!target) return;
    setName(target.name);
    setDescription(target.description);
    setError(null);
    const t = window.setTimeout(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), textarea:not([disabled])'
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
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [target, onCancel]);

  if (!target) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onSave(target.id, name, description);
    if (!res.ok) {
      setError(res.error ?? 'Could not rename case.');
      nameInputRef.current?.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--hud-overlay-backdrop)] p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="hud-paper-sheet relative max-h-[calc(100dvh-24px)] w-[min(28rem,calc(100vw-24px))] overflow-y-auto rounded-[6px] border border-[var(--hud-paper-border)] p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-[5px] border border-[var(--hud-paper-border)]/50 bg-[var(--hud-key-bg)] text-[var(--hud-ink)]"
            >
              <Pencil className="h-4 w-4" />
            </span>
            <h2
              id={headingId}
              className="font-hud-heading text-base tracking-[0.06em] text-[var(--hud-ink)]"
            >
              Rename Case
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close rename case dialog"
            className="flex h-8 w-8 items-center justify-center rounded-[4px] text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={nameId}
              className="font-hud-heading text-xs tracking-[0.07em] text-[var(--hud-ink)]"
            >
              Case Name <span className="text-[var(--hud-red)]">*</span>
            </label>
            <input
              ref={nameInputRef}
              id={nameId}
              type="text"
              required
              maxLength={CASE_NAME_MAX_CHARS}
              value={name}
              aria-invalid={error !== null}
              aria-describedby={error ? errId : undefined}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              className="h-10 w-full rounded-[4px] border border-[var(--hud-paper-border)]/75 bg-[var(--hud-input-bg)] px-3 font-hud-data text-[15px] font-bold text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
            />
            {error && (
              <p
                id={errId}
                role="alert"
                className="font-hud-data text-xs font-bold text-[var(--hud-red)]"
              >
                {error}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={descId}
              className="font-hud-heading text-xs tracking-[0.07em] text-[var(--hud-ink)]"
            >
              Description
            </label>
            <textarea
              id={descId}
              rows={3}
              maxLength={CASE_DESC_MAX_CHARS}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full resize-none rounded-[4px] border border-[var(--hud-paper-border)]/75 bg-[var(--hud-input-bg)] px-3 py-2 font-hud-data text-[15px] text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
            />
          </div>

          <div className="mt-1 flex flex-col-reverse gap-2.5 border-t border-dashed border-[var(--hud-paper-stitch)]/60 pt-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCancel}
              className="hud-key flex min-h-[42px] items-center justify-center rounded-[4px] px-4 font-hud-heading text-xs tracking-[0.08em]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[42px] items-center justify-center rounded-[4px] border border-[#14392C] bg-[#1E5440] px-5 font-hud-heading text-xs tracking-[0.09em] text-[#F3EDE0] shadow-[0_2px_0_#102B21] hover:bg-[#24624B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hud-focus-ring)]"
            >
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
