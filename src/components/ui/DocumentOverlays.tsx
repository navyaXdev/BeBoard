import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useDocumentsStore } from '../../store/useDocumentsStore';

export function DocumentDeleteDialog() {
  const confirmStackId = useDocumentsStore((s) => s.confirmDeleteStackId);
  const confirmFileId = useDocumentsStore((s) => s.confirmDeleteFileId);
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const files = useDocumentsStore((s) => s.files);
  const requestDeleteStackConfirm = useDocumentsStore(
    (s) => s.requestDeleteStackConfirm
  );
  const requestDeleteFileConfirm = useDocumentsStore(
    (s) => s.requestDeleteFileConfirm
  );
  const deletePinnedStack = useDocumentsStore((s) => s.deletePinnedStack);
  const deleteDocumentFile = useDocumentsStore((s) => s.deleteDocumentFile);

  const stack = confirmStackId
    ? pinnedDocs.find((d) => d.id === confirmStackId) ?? null
    : null;
  const file = confirmFileId
    ? files.find((f) => f.id === confirmFileId) ?? null
    : null;

  const isOpen = stack !== null || file !== null;
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const prevActive = document.activeElement as HTMLElement | null;
    confirmBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (stack) requestDeleteStackConfirm(null);
        if (file) requestDeleteFileConfirm(null);
        prevActive?.focus?.();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (stack) {
          deletePinnedStack(stack.id);
        } else if (file) {
          void deleteDocumentFile(file.id);
        }
        prevActive?.focus?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    isOpen,
    stack?.id,
    file?.id,
    requestDeleteStackConfirm,
    requestDeleteFileConfirm,
    deletePinnedStack,
    deleteDocumentFile,
  ]);

  if (!isOpen) return null;

  const title = stack
    ? files.find((f) => f.id === stack.documentId)?.title ?? 'Document'
    : file?.title ?? 'Document';

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={stack ? `Remove stack ${title}` : `Delete PDF ${title}`}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4"
    >
      <div className="hud-paper-sheet hud-paper-curl relative w-[min(22rem,calc(100vw-24px))] rounded-[4px] p-4">
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />

        <div className="relative space-y-3">
          <h2 className="font-hud-heading text-sm text-[var(--hud-ink)]">
            {stack ? `Remove "${title}" Stack?` : `Delete "${title}" From Library?`}
          </h2>
          <p className="font-hud-data text-sm text-[var(--hud-ink-soft)]">
            {stack
              ? 'This removes the stack from the board. The PDF stays saved in your library.'
              : 'This deletes the PDF from your library and removes any stacks using it from the board.'}
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                if (stack) requestDeleteStackConfirm(null);
                if (file) requestDeleteFileConfirm(null);
              }}
              aria-label="Cancel delete"
              className="hud-key min-h-[36px] rounded-[2px] px-3 font-hud-heading text-xs leading-none"
            >
              Cancel
            </button>
            <button
              ref={confirmBtnRef}
              type="button"
              onClick={() => {
                if (stack) deletePinnedStack(stack.id);
                else if (file) void deleteDocumentFile(file.id);
              }}
              aria-label={stack ? `Confirm remove stack ${title}` : `Confirm delete PDF ${title}`}
              className="min-h-[36px] rounded-[2px] border border-[#5A1B15] bg-[#8E2F25] px-3 font-hud-heading text-xs leading-none text-[#EADBB8] shadow-[0_2px_0_#4F1711] hover:bg-[#A0352A] focus-visible:outline-2 focus-visible:outline-[#2B2118] focus-visible:outline-offset-2"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DocumentStatusToast() {
  const statusMessage = useDocumentsStore((s) => s.statusMessage);
  const setStatusMessage = useDocumentsStore((s) => s.setStatusMessage);

  useEffect(() => {
    if (!statusMessage) return;
    const t = window.setTimeout(() => setStatusMessage(null), 5000);
    return () => window.clearTimeout(t);
  }, [statusMessage, setStatusMessage]);

  if (!statusMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="hud-paper-sheet hud-paper-curl fixed right-4 top-28 z-50 flex max-w-[min(22rem,calc(100vw-24px))] items-center gap-2 rounded-[4px] border border-[#8E2F25] px-3 py-2 shadow-[0_8px_18px_rgba(0,0,0,0.55)]"
    >
      <span className="font-hud-data text-sm font-bold text-[#8E2F25]">
        {statusMessage}
      </span>
      <button
        type="button"
        onClick={() => setStatusMessage(null)}
        aria-label="Dismiss document message"
        className="hud-key flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
