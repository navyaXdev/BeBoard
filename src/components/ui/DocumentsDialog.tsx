import { useEffect, useRef, useState } from 'react';
import { Check, FileText, Layers, Pencil, Trash2, Upload, X } from 'lucide-react';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import {
  MAX_DOCUMENT_FILES,
  MAX_DOCUMENT_TITLE_CHARS,
  type DocumentFile,
} from '../../types/document';
import { clampDocumentTitle } from '../../utils/documentBounds';
import { defaultDocumentStorage } from '../../utils/documentStorage';
import { executeLibraryPinOpen } from '../../utils/pagePickerRecovery';
import { inspectPdfMetadata, preparePdfImport } from '../../utils/pdfLoader';

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function LibraryThumb({ docId }: { docId: string }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objUrl: string | null = null;
    defaultDocumentStorage
      .loadThumb(docId)
      .then((blob) => {
        if (!active || !blob) return;
        objUrl = URL.createObjectURL(blob);
        setUrl(objUrl);
      })
      .catch(() => {});

    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [docId]);

  if (url) {
    return (
      <img
        src={url}
        alt=""
        className="h-14 w-11 shrink-0 rounded-[2px] border border-[var(--hud-ink)]/40 bg-white object-contain"
      />
    );
  }
  return (
    <div className="flex h-14 w-11 shrink-0 items-center justify-center rounded-[2px] border border-[var(--hud-ink)]/40 bg-[var(--hud-input-bg)] text-[var(--hud-ink-soft)]">
      <FileText className="h-5 w-5" />
    </div>
  );
}

function DocumentLibraryRow({
  doc,
  onPinPages,
  onDelete,
  onRename,
}: {
  doc: DocumentFile;
  onPinPages: (doc: DocumentFile) => void;
  onDelete: (doc: DocumentFile) => void;
  onRename: (id: string, title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(doc.title);

  useEffect(() => {
    setDraft(doc.title);
  }, [doc.title]);

  const commitRename = () => {
    const clean = clampDocumentTitle(draft);
    if (clean) onRename(doc.id, clean);
    else setDraft(doc.title);
    setEditing(false);
  };

  return (
    <div className="flex flex-col gap-2 rounded-[3px] border border-[var(--hud-ink)]/50 bg-[var(--hud-key-bg)]/75 p-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-2.5">
        <LibraryThumb docId={doc.id} />
        <div className="min-w-0 flex-1">
          {editing ? (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={draft}
                maxLength={MAX_DOCUMENT_TITLE_CHARS}
                aria-label={`Rename ${doc.title}`}
                autoFocus
                onChange={(e) => setDraft(e.target.value.slice(0, MAX_DOCUMENT_TITLE_CHARS))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setDraft(doc.title);
                    setEditing(false);
                  }
                }}
                onBlur={commitRename}
                className="min-w-0 flex-1 rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-input-bg)] px-2 py-0.5 font-hud-data text-sm font-bold text-[var(--hud-ink)] focus:outline-none"
              />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={commitRename}
                aria-label="Save document title"
                className="hud-key flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px]"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="truncate font-hud-data text-sm font-bold text-[var(--hud-ink)]">
                {doc.title}
              </span>
              <button
                type="button"
                onClick={() => setEditing(true)}
                aria-label={`Rename ${doc.title}`}
                title="Rename document"
                className="rounded-[2px] p-1 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-paper)] hover:text-[var(--hud-ink)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
              >
                <Pencil className="h-3 w-3" />
              </button>
            </div>
          )}
          <div className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
            {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'} · {formatByteSize(doc.byteSize)}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPinPages(doc)}
          aria-label={`Pin pages from ${doc.title}`}
          className="hud-key flex min-h-[36px] items-center gap-1 rounded-[2px] px-2.5 font-hud-heading text-xs"
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Pin pages</span>
        </button>
        <button
          type="button"
          onClick={() => onDelete(doc)}
          aria-label={`Delete PDF ${doc.title}`}
          className="hud-key flex min-h-[36px] items-center gap-1 rounded-[2px] border border-[var(--hud-red)]/60 px-2.5 font-hud-heading text-xs text-[var(--hud-red)]"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Delete</span>
        </button>
      </div>
    </div>
  );
}

export function DocumentsDialog() {
  const isOpen = useDocumentsStore((s) => s.isDocumentsDialogOpen);
  const pickerSession = useDocumentsStore((s) => s.pickerSession);
  const files = useDocumentsStore((s) => s.files);
  const closeDocumentsDialog = useDocumentsStore((s) => s.closeDocumentsDialog);
  const openPickerSession = useDocumentsStore((s) => s.openPickerSession);
  const renameDocumentFile = useDocumentsStore((s) => s.renameDocumentFile);
  const requestDeleteFileConfirm = useDocumentsStore((s) => s.requestDeleteFileConfirm);
  const setStatusMessage = useDocumentsStore((s) => s.setStatusMessage);
  const confirmDeleteFileId = useDocumentsStore((s) => s.confirmDeleteFileId);

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const visible = isOpen && pickerSession === null;

  useEffect(() => {
    if (!visible) return;
    setLocalError(null);
    const timer = window.setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (useDocumentsStore.getState().confirmDeleteFileId !== null) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeDocumentsDialog();
        const docBtn = document.querySelector<HTMLButtonElement>(
          '[data-beboard-doc-btn="true"]'
        );
        docBtn?.focus();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [visible, closeDocumentsDialog, confirmDeleteFileId]);

  const handleClose = () => {
    closeDocumentsDialog();
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>('[data-beboard-doc-btn="true"]')
        ?.focus();
    });
  };

  const handleUploadFile = async (file: File) => {
    if (files.length >= MAX_DOCUMENT_FILES) {
      setLocalError(`Library limit reached (${MAX_DOCUMENT_FILES} PDFs maximum).`);
      return;
    }
    setLocalError(null);
    setIsLoadingFile(true);
    try {
      const prepared = await preparePdfImport(file, file.name);
      closeDocumentsDialog();
      openPickerSession({
        mode: 'import',
        documentId: prepared.documentId,
        file: prepared.file,
        title: prepared.title,
        pageCount: prepared.pageCount,
        firstPageAspectHW: prepared.firstPageAspectHW,
        thumbBlob: prepared.thumbBlob,
      });
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Could not open PDF file.'
      );
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handlePinFromLibrary = async (doc: DocumentFile) => {
    setLocalError(null);
    setStatusMessage(null);
    setIsLoadingFile(true);
    try {
      const result = await executeLibraryPinOpen({
        docId: doc.id,
        loadBlob: (id) => defaultDocumentStorage.load(id),
        inspectMeta: (id, blob) => inspectPdfMetadata(id, blob),
      });
      if (!result.ok) {
        setLocalError(result.error);
        return;
      }
      setLocalError(null);
      closeDocumentsDialog();
      openPickerSession({
        mode: 'library-pin',
        documentId: doc.id,
        title: doc.title,
        pageCount: doc.pageCount,
        firstPageAspectHW: result.firstPageAspectHW,
      });
    } finally {
      setIsLoadingFile(false);
    }
  };

  if (!visible) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="PDF Documents Library"
        className="hud-paper-sheet hud-paper-curl relative flex max-h-[calc(100vh-24px)] w-[min(38rem,calc(100vw-24px))] flex-col rounded-[4px] p-4"
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-2 top-2" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-2 top-2" />

        {/* Header */}
        <div className="relative flex items-center justify-between gap-2 pb-3">
          <div>
            <h2 className="font-hud-heading text-base text-[var(--hud-ink)]">
              Case Documents ({files.length} / {MAX_DOCUMENT_FILES})
            </h2>
            <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              PDF files stored locally on this device (max 40 MB · 300 pages)
            </p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={handleClose}
            aria-label="Close documents dialog"
            className="hud-key flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Upload bar */}
        <div className="relative flex flex-wrap items-center gap-2 pb-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf"
            aria-hidden="true"
            tabIndex={-1}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleUploadFile(f);
            }}
          />
          <button
            type="button"
            disabled={isLoadingFile || files.length >= MAX_DOCUMENT_FILES}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Upload PDF file"
            className="hud-key flex min-h-[40px] items-center gap-2 rounded-[3px] px-3.5 font-hud-heading text-xs"
          >
            <Upload className="h-4 w-4" />
            <span>{isLoadingFile ? 'Reading PDF...' : 'Upload PDF'}</span>
          </button>
          <span className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
            Or drop any .pdf file directly onto the board
          </span>
        </div>

        {localError && (
          <div
            role="alert"
            className="relative mb-3 rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-key-bg)] px-3 py-1.5 font-hud-data text-xs font-bold text-[var(--hud-red)]"
          >
            {localError}
          </div>
        )}

        {/* Document list */}
        <div className="relative flex-1 space-y-2 overflow-y-auto pr-0.5">
          {files.length === 0 ? (
            <div className="rounded-[3px] border border-dashed border-[var(--hud-paper-stitch)] bg-[var(--hud-key-bg)]/40 p-6 text-center font-hud-data text-sm font-semibold text-[var(--hud-ink-soft)]">
              No PDF documents yet. Upload a PDF or drop one onto the board to select pages to pin.
            </div>
          ) : (
            files.map((doc) => (
              <DocumentLibraryRow
                key={doc.id}
                doc={doc}
                onPinPages={(d) => void handlePinFromLibrary(d)}
                onDelete={(d) => requestDeleteFileConfirm(d.id)}
                onRename={renameDocumentFile}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
