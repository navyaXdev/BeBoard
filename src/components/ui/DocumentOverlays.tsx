import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { deleteBoardSelection } from '../../utils/groupOperations';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog';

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
  const deleteDocumentFile = useDocumentsStore((s) => s.deleteDocumentFile);

  const stack = confirmStackId
    ? pinnedDocs.find((d) => d.id === confirmStackId) ?? null
    : null;
  const file = confirmFileId
    ? files.find((f) => f.id === confirmFileId) ?? null
    : null;

  const isOpen = stack !== null || file !== null;
  const stackFile = stack
    ? files.find((f) => f.id === stack.documentId) ?? null
    : null;
  const title = stack
    ? stackFile?.title ?? 'Document'
    : file?.title ?? 'Document';

  const affectedStacks = file
    ? pinnedDocs.filter((d) => d.documentId === file.id).length
    : 0;

  const itemMeta = stack
    ? `${stack.pages.length} ${stack.pages.length === 1 ? 'pinned page' : 'pinned pages'}`
    : file
      ? affectedStacks > 0
        ? `${file.pageCount} ${file.pageCount === 1 ? 'page' : 'pages'} · ${affectedStacks} ${affectedStacks === 1 ? 'stack' : 'stacks'} on board will also be removed`
        : `${file.pageCount} ${file.pageCount === 1 ? 'page' : 'pages'} · not currently pinned on the board`
      : null;

  return (
    <ConfirmDeleteDialog
      isOpen={isOpen}
      zIndexClass="z-[60]"
      iconVariant={stack ? 'trash' : 'warning'}
      heading={stack ? 'Remove Stack From Board?' : 'Delete PDF From Library?'}
      itemLabel={title}
      itemMeta={itemMeta}
      description={
        stack
          ? 'This removes the pinned page stack from the board. The original PDF stays saved in your library.'
          : 'This deletes the PDF file from your local library and removes any pinned stacks using it from the board.'
      }
      warningText={
        file
          ? 'Permanent action — this PDF cannot be recovered after deletion.'
          : null
      }
      confirmLabel={stack ? 'Remove Stack' : 'Delete PDF'}
      confirmPendingLabel={stack ? 'Removing...' : 'Deleting...'}
      confirmAriaLabel={
        stack ? `Confirm remove stack ${title}` : `Confirm delete PDF ${title}`
      }
      cancelAriaLabel="Cancel delete"
      onCancel={() => {
        if (stack) requestDeleteStackConfirm(null);
        if (file) requestDeleteFileConfirm(null);
      }}
      onConfirm={() => {
        if (stack) deleteBoardSelection([{ kind: 'document', id: stack.id }]);
        else if (file) return deleteDocumentFile(file.id);
      }}
    />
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
      className="hud-paper-sheet hud-paper-curl fixed right-4 top-28 z-50 flex max-w-[min(22rem,calc(100vw-24px))] items-center gap-2 rounded-[4px] border border-[var(--hud-red)] px-3 py-2 shadow-[0_8px_18px_rgba(0,0,0,0.55)]"
    >
      <span className="font-hud-data text-sm font-bold text-[var(--hud-red)]">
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
