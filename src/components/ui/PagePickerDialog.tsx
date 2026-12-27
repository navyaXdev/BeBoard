import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Save,
  X,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { MAX_STACK_PAGES } from '../../types/document';
import { defaultDocumentStorage } from '../../utils/documentStorage';
import {
  type PdfBlobStatus,
  loadPickerPdfBlob,
  resolvePickerFirstPageAspect,
} from '../../utils/pagePickerRecovery';
import {
  movePageInSelection,
  parsePageRangeInput,
  removePageFromSelection,
  togglePageInSelection,
} from '../../utils/pageSelection';
import {
  cancelQueuedRendersForDoc,
  enqueuePdfPageRender,
  getPdfPageAspectRatioHW,
  isRenderCancelledError,
} from '../../utils/pdfLoader';

function LazyPageThumbnail({
  docId,
  blob,
  pageNumber,
  selectionOrder,
  onToggle,
}: {
  docId: string;
  blob: Blob | null;
  pageNumber: number;
  selectionOrder: number; // 1-based if selected, 0 otherwise
  onToggle: (pageNum: number) => void;
}) {
  const cardRef = useRef<HTMLButtonElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
          } else {
            setIsVisible(false);
          }
        }
      },
      { rootMargin: '140px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible || !blob || thumbUrl || failed) return;
    const ac = new AbortController();
    let objectUrl: string | null = null;

    void enqueuePdfPageRender({
      docId,
      blob,
      pageNumber,
      targetLongSidePx: 240,
      priority: 12,
      signal: ac.signal,
    })
      .then(
        (canvas) =>
          new Promise<Blob | null>((resolve) => {
            canvas.toBlob((b) => {
              canvas.width = 0;
              canvas.height = 0;
              resolve(b);
            }, 'image/webp', 0.8);
          })
      )
      .then((resBlob) => {
        if (ac.signal.aborted) return;
        if (!resBlob) {
          setFailed(true);
          return;
        }
        objectUrl = URL.createObjectURL(resBlob);
        setThumbUrl(objectUrl);
      })
      .catch((err) => {
        if (!ac.signal.aborted && !isRenderCancelledError(err)) {
          setFailed(true);
        }
      });

    return () => {
      ac.abort();
      if (objectUrl && !thumbUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [isVisible, blob, docId, pageNumber, thumbUrl, failed]);

  useEffect(() => {
    return () => {
      if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    };
  }, [thumbUrl]);

  const selected = selectionOrder > 0;
  const ariaLabel = failed
    ? `Page ${pageNumber}, cannot render`
    : selected
      ? `Page ${pageNumber}, selected as number ${selectionOrder}`
      : `Page ${pageNumber}, not selected`;

  return (
    <button
      ref={cardRef}
      type="button"
      disabled={failed}
      aria-pressed={selected}
      aria-label={ariaLabel}
      onClick={() => onToggle(pageNumber)}
      className={[
        'group relative flex w-[120px] flex-col items-center rounded-[3px] border p-1.5 transition-transform focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2',
        selected
          ? 'border-2 border-[var(--hud-ink)] bg-[var(--hud-key-bg)] shadow-[0_3px_8px_rgba(0,0,0,0.28)]'
          : 'border-[var(--hud-paper-stitch)]/70 bg-[var(--hud-input-bg)] hover:-translate-y-0.5 hover:border-[var(--hud-ink)]',
        failed ? 'cursor-not-allowed opacity-60' : '',
      ].join(' ')}
    >
      <div className="relative flex h-[142px] w-full items-center justify-center overflow-hidden rounded-[2px] border border-[var(--hud-ink)]/20 bg-white">
        {failed ? (
          <span className="px-2 text-center font-hud-data text-xs font-bold text-[var(--hud-red)]">
            Cannot render
          </span>
        ) : thumbUrl ? (
          <img
            src={thumbUrl}
            alt=""
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="font-hud-data text-lg font-bold text-[var(--hud-ink-soft)]/60">
            {pageNumber}
          </span>
        )}

        {selected && (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 flex h-6 min-w-[24px] items-center justify-center rounded-full border border-[var(--hud-ink)] bg-[var(--hud-red)] px-1.5 font-hud-data text-xs font-bold text-[var(--hud-red-fg)] shadow"
          >
            {selectionOrder}
          </span>
        )}
      </div>
      <span className="mt-1 font-hud-data text-xs font-bold text-[var(--hud-ink)]">
        Page {pageNumber}
      </span>
    </button>
  );
}

export function PagePickerDialog() {
  const session = useDocumentsStore((s) => s.pickerSession);
  const openPickerSession = useDocumentsStore((s) => s.openPickerSession);
  const saveDocumentAndMaybePin = useDocumentsStore(
    (s) => s.saveDocumentAndMaybePin
  );
  const pinFromExistingDocument = useDocumentsStore(
    (s) => s.pinFromExistingDocument
  );
  const updateStackPages = useDocumentsStore((s) => s.updateStackPages);
  const setStatusMessage = useDocumentsStore((s) => s.setStatusMessage);

  const [selectedPages, setSelectedPages] = useState<number[]>([]);
  const [rangeText, setRangeText] = useState('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [limitMsg, setLimitMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [blobStatus, setBlobStatus] = useState<PdfBlobStatus>('loading');
  const [blobError, setBlobError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const rangeInputRef = useRef<HTMLInputElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const submittingRef = useRef(false);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    const seq = ++loadSeqRef.current;
    submittingRef.current = false;
    setIsSaving(false);
    setSubmitError(null);
    setRangeText('');
    setRangeError(null);
    setLimitMsg(null);

    if (!session) {
      setBlob(null);
      setBlobStatus('loading');
      setBlobError(null);
      return;
    }

    if (session.mode === 'edit-pages') {
      setSelectedPages([...session.initialPages]);
    } else {
      setSelectedPages([]);
    }

    if (session.mode === 'import') {
      setBlob(session.file);
      setBlobStatus('ready');
      setBlobError(null);
      return;
    }

    let active = true;
    setBlob(null);
    setBlobStatus('loading');
    setBlobError(null);

    void loadPickerPdfBlob({
      mode: session.mode,
      documentId: session.documentId,
      loadFromStorage: (id) => defaultDocumentStorage.load(id),
    }).then((res) => {
      if (!active || loadSeqRef.current !== seq) return;
      setBlob(res.blob);
      setBlobStatus(res.status);
      setBlobError(res.error);
    });

    return () => {
      active = false;
    };
  }, [session]);

  // Cancel queued/running renders cleanly when picker closes
  useEffect(() => {
    if (!session) return;
    const docId = session.documentId;
    return () => {
      cancelQueuedRendersForDoc(docId);
    };
  }, [session?.documentId]);

  const closePicker = () => {
    if (session) {
      cancelQueuedRendersForDoc(session.documentId);
    }
    openPickerSession(null);
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>('[data-beboard-doc-btn="true"]')
        ?.focus();
    });
  };

  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closePicker();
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
  }, [session]);

  if (!session) return null;

  const handleTogglePage = (pNum: number) => {
    setRangeError(null);
    setSubmitError(null);
    const res = togglePageInSelection(selectedPages, pNum, MAX_STACK_PAGES);
    setSelectedPages(res.pages);
    setLimitMsg(res.hitLimit ? 'Max 20 pages' : null);
  };

  const handleApplyRange = () => {
    const text = rangeText.trim();
    if (!text) {
      setRangeError(null);
      return;
    }
    const res = parsePageRangeInput(
      text,
      session.pageCount,
      selectedPages,
      MAX_STACK_PAGES
    );
    if (!res.valid) {
      setRangeError(res.error ?? 'Invalid page range.');
      return;
    }
    setRangeError(null);
    setSubmitError(null);
    setSelectedPages(res.pages);
    setRangeText('');
    setLimitMsg(res.truncatedToLimit ? 'Max 20 pages' : null);
  };

  const handleSelectAll = () => {
    setRangeError(null);
    setSubmitError(null);
    const count = Math.min(MAX_STACK_PAGES, session.pageCount);
    const list: number[] = [];
    for (let i = 1; i <= count; i++) list.push(i);
    setSelectedPages(list);
    setLimitMsg(session.pageCount > MAX_STACK_PAGES ? 'Max 20 pages' : null);
  };

  const handleClear = () => {
    setSelectedPages([]);
    setLimitMsg(null);
    setRangeError(null);
    setSubmitError(null);
  };

  const occupiedPositions = () => [
    ...useNotesStore.getState().notes.map((n) => ({ x: n.x, y: n.y })),
    ...usePhotosStore.getState().photos.map((p) => ({ x: p.x, y: p.y })),
  ];

  const handleSubmit = async (pinToBoard: boolean) => {
    if (submittingRef.current) return;
    if (pinToBoard && (selectedPages.length === 0 || blobStatus !== 'ready')) {
      return;
    }
    if (!pinToBoard && session.mode !== 'import') return;

    submittingRef.current = true;
    setSubmitError(null);
    setIsSaving(true);
    try {
      const getCenter = useCameraStore.getState().getBoardCenterPoint;
      const center = getCenter ? getCenter() : { x: 0, y: 0 };
      const bounds = useBoardStore.getState().bounds;

      const resolvedAspect = await resolvePickerFirstPageAspect({
        mode: session.mode,
        sessionAspectHW:
          session.mode === 'import' || session.mode === 'library-pin'
            ? session.firstPageAspectHW
            : undefined,
        documentId: session.documentId,
        blob,
        selectedFirstPage: pinToBoard ? selectedPages[0] : undefined,
        inspectPageAspect: (docId, b, pageNum) =>
          getPdfPageAspectRatioHW(docId, b, pageNum),
      });

      if (session.mode === 'import') {
        const res = await saveDocumentAndMaybePin({
          documentId: session.documentId,
          fileBlob: session.file,
          thumbBlob: session.thumbBlob,
          title: session.title,
          pageCount: session.pageCount,
          pages: pinToBoard ? selectedPages : null,
          firstPageAspectHW: resolvedAspect ?? session.firstPageAspectHW,
          targetX: center?.x ?? 0,
          targetY: center?.y ?? 0,
          bounds,
          occupiedPositions: occupiedPositions(),
        });
        const ok = pinToBoard
          ? res.pinnedStackId !== null
          : res.savedDocumentId !== null;
        if (!ok) {
          setSubmitError(
            useDocumentsStore.getState().statusMessage ??
              'Could not save the PDF. Your selected pages were kept.'
          );
          return;
        }
      } else if (session.mode === 'library-pin') {
        if (resolvedAspect === undefined) {
          setSubmitError(
            'Could not determine PDF page dimensions. Please try again.'
          );
          return;
        }
        const stackId = pinFromExistingDocument(
          session.documentId,
          selectedPages,
          resolvedAspect,
          center?.x ?? 0,
          center?.y ?? 0,
          bounds,
          occupiedPositions()
        );
        if (!stackId) {
          setSubmitError(
            useDocumentsStore.getState().statusMessage ??
              'Could not pin selected pages to the board.'
          );
          return;
        }
      } else {
        const ok = updateStackPages(
          session.stackId,
          selectedPages,
          resolvedAspect
        );
        if (!ok) {
          setSubmitError(
            useDocumentsStore.getState().statusMessage ??
              'Could not update pinned pages. Your selected pages were kept.'
          );
          return;
        }
      }

      setStatusMessage(null);
      closePicker();
    } catch {
      setSubmitError('Could not complete PDF action. Your selected pages were kept.');
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const canInteractWithPages = blobStatus === 'ready' && !isSaving;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closePicker();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Choose pages for ${session.title}`}
        className="hud-paper-sheet hud-paper-curl relative flex max-h-[calc(100vh-24px)] w-[min(46rem,calc(100vw-24px))] flex-col rounded-[4px] p-4"
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-2 top-2" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-2 top-2" />

        {/* Header */}
        <div className="relative flex items-start justify-between gap-2 pb-2.5">
          <div className="min-w-0">
            <h2 className="truncate font-hud-heading text-base text-[var(--hud-ink)]">
              {session.title}
            </h2>
            <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              Pick pages in flip order (up to {MAX_STACK_PAGES} · {session.pageCount} total)
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={closePicker}
            aria-label="Close page picker"
            className="hud-key flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Range input + Select all / Clear */}
        <div className="relative flex flex-wrap items-center gap-2 pb-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <input
              ref={rangeInputRef}
              type="text"
              value={rangeText}
              aria-label="Page range input (for example 1-3, 5, 8)"
              placeholder="Range e.g. 1-3, 5, 8"
              onChange={(e) => {
                setRangeText(e.target.value);
              }}
              onBlur={handleApplyRange}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleApplyRange();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopImmediatePropagation();
                  closePicker();
                }
              }}
              className="min-w-[140px] flex-1 rounded-[2px] border border-[var(--hud-ink)]/65 bg-[var(--hud-input-bg)] px-2.5 py-1.5 font-hud-data text-sm font-semibold text-[var(--hud-ink)] focus:border-[var(--hud-ink)] focus:outline-none disabled:opacity-60"
              disabled={!canInteractWithPages}
            />
            <button
              type="button"
              disabled={!canInteractWithPages}
              onClick={handleApplyRange}
              aria-label="Apply page range"
              className="hud-key min-h-[34px] rounded-[2px] px-2.5 font-hud-heading text-xs"
            >
              Apply
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!canInteractWithPages}
              onClick={handleSelectAll}
              aria-label="Select up to 20 pages"
              className="hud-key min-h-[34px] rounded-[2px] px-2.5 font-hud-data text-xs font-bold"
            >
              Select all
            </button>
            <button
              type="button"
              disabled={!canInteractWithPages || selectedPages.length === 0}
              onClick={handleClear}
              aria-label="Clear selected pages"
              className="hud-key min-h-[34px] rounded-[2px] px-2.5 font-hud-data text-xs font-bold"
            >
              Clear
            </button>
          </div>
        </div>

        {(submitError || blobError) && (
          <div
            role="alert"
            className="relative mb-2 rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-key-bg)] px-3 py-1.5 font-hud-data text-xs font-bold text-[var(--hud-red)]"
          >
            {submitError ?? blobError}
          </div>
        )}

        {(rangeError || limitMsg) && (
          <div
            role="alert"
            className="relative mb-2 font-hud-data text-xs font-bold text-[var(--hud-red)]"
          >
            {rangeError ?? limitMsg}
          </div>
        )}

        {/* Selected order tray (accessible reorder + remove) */}
        <div className="relative mb-2.5 rounded-[3px] border border-[var(--hud-paper-stitch)]/70 bg-[var(--hud-key-bg)]/70 p-2">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-hud-data text-xs font-bold text-[var(--hud-ink)]">
              Stack Order ({selectedPages.length} / {MAX_STACK_PAGES})
            </span>
          </div>
          {selectedPages.length === 0 ? (
            <div className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              Click page thumbnails below or enter a range to add pages.
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
              {selectedPages.map((pNum, idx) => (
                <div
                  key={pNum}
                  className="flex items-center gap-0.5 rounded-[2px] border border-[var(--hud-ink)]/70 bg-[var(--hud-input-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)]"
                >
                  <span className="mr-1 text-[var(--hud-red)]">{idx + 1}.</span>
                  <span>p.{pNum}</span>
                  <button
                    type="button"
                    disabled={!canInteractWithPages || idx === 0}
                    onClick={() =>
                      setSelectedPages(movePageInSelection(selectedPages, idx, -1))
                    }
                    aria-label={`Move page ${pNum} earlier`}
                    className="ml-0.5 rounded p-0.5 hover:bg-[var(--hud-paper)] disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={
                      !canInteractWithPages || idx === selectedPages.length - 1
                    }
                    onClick={() =>
                      setSelectedPages(movePageInSelection(selectedPages, idx, 1))
                    }
                    aria-label={`Move page ${pNum} later`}
                    className="rounded p-0.5 hover:bg-[var(--hud-paper)] disabled:opacity-30"
                  >
                    <ChevronRight className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={!canInteractWithPages}
                    onClick={() =>
                      setSelectedPages(removePageFromSelection(selectedPages, pNum))
                    }
                    aria-label={`Remove page ${pNum}`}
                    className="rounded p-0.5 text-[var(--hud-red)] hover:bg-[var(--hud-paper)] disabled:opacity-30"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Thumbnail grid (~120px wide cards, lazy rendered via IntersectionObserver) */}
        <div className="relative flex-1 overflow-y-auto rounded-[3px] border border-[var(--hud-ink)]/30 bg-[var(--hud-paper)]/45 p-2">
          {blobStatus === 'loading' ? (
            <div
              role="status"
              aria-live="polite"
              className="flex min-h-[160px] items-center justify-center p-6 text-center font-hud-data text-sm font-semibold text-[var(--hud-ink-soft)]"
            >
              Loading PDF pages from device storage...
            </div>
          ) : blobStatus === 'missing' || blobStatus === 'error' ? (
            <div className="flex min-h-[160px] items-center justify-center p-6 text-center font-hud-data text-sm font-semibold text-[var(--hud-red)]">
              {blobError ??
                'PDF pages cannot be previewed because the file is unavailable.'}
            </div>
          ) : (
            <div className="flex flex-wrap justify-center gap-2.5">
              {Array.from({ length: session.pageCount }).map((_, idx) => {
                const pageNum = idx + 1;
                const selIdx = selectedPages.indexOf(pageNum);
                return (
                  <LazyPageThumbnail
                    key={pageNum}
                    docId={session.documentId}
                    blob={blob}
                    pageNumber={pageNum}
                    selectionOrder={selIdx === -1 ? 0 : selIdx + 1}
                    onToggle={handleTogglePage}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Footer action buttons */}
        <div className="relative mt-3 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={closePicker}
            aria-label="Cancel page selection"
            className="hud-key min-h-[38px] rounded-[3px] px-3 font-hud-heading text-xs"
          >
            Cancel
          </button>

          {session.mode === 'import' && selectedPages.length === 0 && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleSubmit(false)}
              aria-label="Save PDF to library only"
              className="hud-key flex min-h-[38px] items-center gap-1.5 rounded-[3px] px-3.5 font-hud-heading text-xs"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save to library only</span>
            </button>
          )}

          <button
            type="button"
            disabled={isSaving || selectedPages.length === 0 || blobStatus !== 'ready'}
            onClick={() => void handleSubmit(true)}
            aria-label={
              session.mode === 'edit-pages'
                ? 'Apply selected pages to stack'
                : 'Pin selected pages to board'
            }
            className="hud-key flex min-h-[38px] items-center gap-1.5 rounded-[3px] px-4 font-hud-heading text-xs"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>
              {isSaving
                ? 'Saving...'
                : session.mode === 'edit-pages'
                  ? 'Apply pages'
                  : 'Pin to board'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
