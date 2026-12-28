import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileArchive, Upload, X } from 'lucide-react';
import type { DuplicateProjectPolicy, ProjectImportResult } from '../../types/project';

interface ImportCaseDialogProps {
  isOpen: boolean;
  onCancel: () => void;
  onImportBytes: (
    bytes: Uint8Array,
    duplicatePolicy?: DuplicateProjectPolicy
  ) => Promise<ProjectImportResult>;
  onImportSuccess: (caseId: string, warnings: string[]) => void;
}

export function ImportCaseDialog({
  isOpen,
  onCancel,
  onImportBytes,
  onImportSuccess,
}: ImportCaseDialogProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [pendingBytes, setPendingBytes] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateInfo, setDuplicateInfo] = useState<{
    caseName: string;
    projectId: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedName(null);
    setPendingBytes(null);
    setBusy(false);
    setError(null);
    setDuplicateInfo(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, busy, onCancel]);

  if (!isOpen) return null;

  const processBytes = async (bytes: Uint8Array, policy?: DuplicateProjectPolicy) => {
    setBusy(true);
    setError(null);
    try {
      const res = await onImportBytes(bytes, policy);
      if (res.cancelled) {
        setDuplicateInfo(null);
        setPendingBytes(null);
        return;
      }
      if (res.duplicateDetected && !res.ok) {
        setPendingBytes(bytes);
        setDuplicateInfo({
          caseName: res.caseName ?? 'Imported Case',
          projectId: res.originalProjectId ?? '',
        });
        return;
      }
      if (!res.ok || !res.caseId) {
        setError(res.error ?? 'Could not import the selected .beboard file.');
        return;
      }
      onImportSuccess(res.caseId, res.warnings ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read project archive.');
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setSelectedName(file.name);
    setDuplicateInfo(null);
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      await processBytes(new Uint8Array(buf));
    } catch {
      setError('Could not read the selected file.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-case-title"
        className="hud-paper-sheet w-full max-w-[30rem] rounded-[6px] border border-[var(--hud-paper-border)] p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-[5px] border border-[#1E5440]/45 bg-[#1E5440]/12 text-[#1E5440] dark:text-[#78C7A4]">
              <FileArchive className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2
                id="import-case-title"
                className="font-hud-heading text-[20px] tracking-[0.06em] text-[var(--hud-ink)]"
              >
                Import Project
              </h2>
              <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                Restore a standalone <span className="font-mono">.beboard</span> project archive
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close import dialog"
            className="rounded p-1.5 text-[var(--hud-ink-soft)] hover:bg-[var(--hud-key-bg)] hover:text-[var(--hud-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".beboard,application/zip,application/octet-stream"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            void handleFile(file);
          }}
        />

        {!duplicateInfo ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (busy) return;
              void handleFile(e.dataTransfer.files?.[0]);
            }}
            className="flex flex-col items-center justify-center gap-3 rounded-[6px] border border-dashed border-[var(--hud-paper-border)]/75 bg-[var(--hud-surface-recessed)]/45 px-5 py-9 text-center"
          >
            <Upload className="h-7 w-7 text-[var(--hud-ink-soft)]" aria-hidden="true" />
            <div>
              <p className="font-hud-data text-sm font-bold text-[var(--hud-ink)]">
                {selectedName ? `Selected: ${selectedName}` : 'Choose a .beboard archive file'}
              </p>
              <p className="mt-1 font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                Drag and drop here, or browse from your computer
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[40px] items-center gap-2 rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-4 font-hud-heading text-[12px] tracking-[0.08em] text-[#F3EDE0] transition-colors hover:bg-[#174333] disabled:opacity-60"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{busy ? 'Validating…' : 'Browse .beboard File'}</span>
            </button>
          </div>
        ) : (
          <div className="rounded-[5px] border border-[var(--hud-brass-dark)] bg-[var(--hud-surface-recessed)]/70 p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hud-brass-dark)]" aria-hidden="true" />
              <div className="font-hud-data text-sm text-[var(--hud-ink)]">
                <p className="font-bold">A case with this project ID already exists.</p>
                <p className="mt-1 text-xs font-semibold text-[var(--hud-ink-soft)]">
                  Importing <span className="font-bold text-[var(--hud-ink)]">&ldquo;{duplicateInfo.caseName}&rdquo;</span> will never overwrite your existing case. Keep both as a new independent copy?
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDuplicateInfo(null);
                  setPendingBytes(null);
                }}
                className="hud-key min-h-[38px] rounded-[4px] px-3.5 font-hud-heading text-[12px] tracking-[0.08em]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !pendingBytes}
                onClick={() => {
                  if (pendingBytes) void processBytes(pendingBytes, 'keep-both');
                }}
                className="min-h-[38px] rounded-[4px] border border-[#1E5440]/60 bg-[#1E5440] px-4 font-hud-heading text-[12px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#174333]"
              >
                {busy ? 'Importing…' : 'Keep Both as Copy'}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-[4px] border border-[var(--hud-red)]/55 bg-[var(--hud-danger-bg)] px-3 py-2 font-hud-data text-xs font-bold text-[var(--hud-red-ink)]"
          >
            {error}
          </div>
        )}

        <div className="mt-5 flex justify-end border-t border-dashed border-[var(--hud-paper-border)]/50 pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="hud-key min-h-[38px] rounded-[4px] px-4 font-hud-heading text-[12px] tracking-[0.08em]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
