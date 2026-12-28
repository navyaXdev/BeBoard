import type { CaseRecord } from '../types/case';
import type {
  DuplicateProjectPolicy,
  ProjectImportResult,
} from '../types/project';
import { useArrowsStore } from '../store/useArrowsStore';
import { useBoardStore } from '../store/useBoardStore';
import { useCameraStore } from '../store/useCameraStore';
import { useCasesStore } from '../store/useCasesStore';
import { useDeleteToastStore } from '../store/useDeleteToastStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingMaterialsStore } from '../store/useDrawingMaterialsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useGlobalHistoryStore } from '../store/useGlobalHistoryStore';
import { useGroupHistoryStore } from '../store/useGroupHistoryStore';
import { useGroupsStore } from '../store/useGroupsStore';
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import { useMultiSelectionStore } from '../store/useMultiSelectionStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useRopesStore } from '../store/useRopesStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { useViewerStore } from '../store/useViewerStore';
import {
  copyCaseDocumentBlobs,
  deleteCaseDocumentBlobs,
  rawDocumentStorage,
  type DocumentBlobStore,
} from './documentStorage';
import {
  copyCaseImageBlobs,
  deleteCaseImageBlobs,
  rawImageStorage,
  type ImageBlobStore,
} from './imageStorage';
import {
  exportCaseToBeboard,
  importParsedBeboardProject,
  parseBeboardProject,
  triggerBeboardDownload,
  type ExportedBeboardProject,
} from './projectFormat';
import {
  caseHasAnyStoredData,
  copyAllCaseStorageKeys,
  deleteAllCaseStorageKeys,
  getActiveWorkspaceCaseId,
  markSaveFailed,
  markSaveInProgress,
  markSaveSucceeded,
  resetSaveStatus,
  setActiveWorkspaceCaseId,
} from './workspaceStorage';
import { migrateLegacyDataToCase } from './legacyMigration';
import { normalizeCaseName, validateCaseName } from '../components/cases/caseUtils';
import { unbindCaseNativeFile } from './desktopProjectBridge';

export interface WorkspaceDeps {
  imageStore?: ImageBlobStore;
  documentStore?: DocumentBlobStore;
}

let activeSwitchNonce = 0;

/**
 * Commits any in-progress inline editors cleanly so pending edits are persisted
 * before leaving or switching away from the currently open case workspace.
 */
export function flushPendingWorkspaceEdits(): void {
  try {
    const notesState = useNotesStore.getState();
    if (notesState.editingNoteId) {
      notesState.finishEditing(notesState.editingNoteId);
    }
  } catch {
    // Non-fatal during workspace switch
  }

  try {
    const tbState = useTextBoxesStore.getState();
    if (tbState.editingTextBoxId) {
      tbState.finishEditing(tbState.editingTextBoxId);
    }
  } catch {
    // Non-fatal during workspace switch
  }

  try {
    const photosState = usePhotosStore.getState();
    if (photosState.editingCaptionPhotoId) {
      photosState.finishCaptionEditing(photosState.editingCaptionPhotoId);
    }
  } catch {
    // Non-fatal during workspace switch
  }

  try {
    const ropesState = useRopesStore.getState();
    if (ropesState.editingLabelRopeId) {
      ropesState.cancelEditingRopeLabel();
    }
  } catch {
    // Non-fatal during workspace switch
  }
}

/**
 * Clears all transient UI selections, viewers, overlays, and undo/redo stacks
 * so zero state leaks across case boundaries.
 */
export function clearTransientWorkspaceState(): void {
  useViewerStore.getState().forceCloseViewerImmediate();
  useDeleteToastStore.getState().dismissDeleteToast();
  useMultiSelectionStore.getState().clearMultiSelection();
  useMultiSelectionStore.getState().setConfirmBulkDeleteOpen(false);
  useGlobalHistoryStore.getState().clear();
  useLayerHistoryStore.getState().clear();
  useLayerHistoryStore.getState().setLayersPanelOpen(false);
  useLayerHistoryStore.getState().setHoveredLayerItem(null);
  useGroupHistoryStore.getState().clear();
}

/**
 * Synchronously re-hydrates ALL 11 case-scoped Zustand stores from the currently
 * active case namespace. Calling this after `setActiveWorkspaceCaseId(nextId)`
 * guarantees stale previous-case objects are replaced atomically.
 */
export function rehydrateAllCaseStores(): void {
  useBoardStore.getState().hydrateBoard();
  useCameraStore.getState().hydrateCamera();
  useNotesStore.getState().hydrateNotes();
  usePhotosStore.getState().hydratePhotos();
  useDocumentsStore.getState().hydrateDocuments();
  useRopesStore.getState().hydrateRopes();
  useTextBoxesStore.getState().hydrateFromStorage();
  useShapesStore.getState().hydrateFromStorage();
  useArrowsStore.getState().hydrateFromStorage();
  useGroupsStore.getState().hydrateGroups();
  useDrawingsStore.getState().hydrateFromStorage();
  useDrawingMaterialsStore.getState().hydrateFromStorage();
}

/**
 * Safely switches the active independent case workspace:
 * 1. Flushes any in-progress inline editor changes into the outgoing case's namespace.
 * 2. Clears transient UI, viewers, multi-selection, and undo/redo stacks.
 * 3. Points `workspaceStorage` strictly at the target `caseId`.
 * 4. Re-hydrates every case-scoped store synchronously from that case's namespace.
 * 5. Updates `useCasesStore` to display the board view for `caseId`.
 */
export function openCaseWorkspace(caseId: string): boolean {
  const casesState = useCasesStore.getState();
  const target = casesState.cases.find((c) => c.id === caseId);
  if (!target) return false;

  const nonce = ++activeSwitchNonce;

  const currentCaseId = getActiveWorkspaceCaseId();
  if (currentCaseId !== null) {
    markSaveInProgress();
    flushPendingWorkspaceEdits();
  }

  if (nonce !== activeSwitchNonce) return false;

  clearTransientWorkspaceState();
  setActiveWorkspaceCaseId(caseId);
  rehydrateAllCaseStores();

  const opened = useCasesStore.getState().openCase(caseId);
  if (!opened) return false;

  if (caseHasAnyStoredData(caseId)) {
    markSaveSucceeded();
  } else {
    resetSaveStatus();
  }
  return true;
}

/**
 * Flushes pending edits and returns to the Case Management homepage.
 */
export function closeCaseWorkspace(): void {
  const currentCaseId = getActiveWorkspaceCaseId();
  if (currentCaseId !== null) {
    markSaveInProgress();
    flushPendingWorkspaceEdits();
    markSaveSucceeded();
  }
  clearTransientWorkspaceState();
  useCasesStore.getState().returnToHome();
}

/**
 * Generates a non-colliding copy name for case duplication.
 */
export function makeDuplicateCaseName(
  sourceName: string,
  existingCases: ReadonlyArray<CaseRecord>
): string {
  const base = normalizeCaseName(sourceName).slice(0, 68).trim() || 'Case';
  for (let i = 1; i <= 99; i++) {
    const suffix = i === 1 ? ' Copy' : ` Copy ${i}`;
    const candidate = `${base}${suffix}`.slice(0, 80);
    if (!validateCaseName(candidate, existingCases)) return candidate;
  }
  return `${base.slice(0, 60)} Copy ${Date.now().toString(36).slice(-4)}`;
}

/**
 * Duplicates a case's metadata, all 19 namespaced localStorage keys, and all
 * scoped IndexedDB image/PDF/thumbnail blobs into a brand-new independent case.
 */
export async function duplicateCaseWorkspace(
  sourceCaseId: string,
  deps: WorkspaceDeps = {}
): Promise<{ ok: boolean; caseRecord?: CaseRecord; error?: string }> {
  const casesState = useCasesStore.getState();
  const source = casesState.cases.find((c) => c.id === sourceCaseId);
  if (!source) return { ok: false, error: 'Source case not found.' };

  if (getActiveWorkspaceCaseId() === sourceCaseId) {
    flushPendingWorkspaceEdits();
  }

  const newName = makeDuplicateCaseName(source.name, casesState.cases);
  const created = casesState.createCase(newName, source.description);
  if (!created.ok || !created.caseRecord) {
    return { ok: false, error: created.error ?? 'Could not create duplicate case.' };
  }

  const targetId = created.caseRecord.id;
  try {
    copyAllCaseStorageKeys(sourceCaseId, targetId);
    await copyCaseImageBlobs(sourceCaseId, targetId, deps.imageStore ?? rawImageStorage);
    await copyCaseDocumentBlobs(sourceCaseId, targetId, deps.documentStore ?? rawDocumentStorage);
    useCasesStore.setState({ statusMessage: `Duplicated "${source.name}" as "${newName}".` });
    return { ok: true, caseRecord: created.caseRecord };
  } catch (err) {
    // Roll back partial duplicate so no corrupt orphan workspace remains
    deleteAllCaseStorageKeys(targetId);
    await deleteCaseImageBlobs(targetId, deps.imageStore ?? rawImageStorage).catch(() => {});
    await deleteCaseDocumentBlobs(targetId, deps.documentStore ?? rawDocumentStorage).catch(() => {});
    useCasesStore.getState().deleteCase(targetId);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to duplicate case data.',
    };
  }
}

/**
 * Permanently deletes a single case and ONLY that case's isolated localStorage keys
 * and IndexedDB blobs. Never deletes legacy unprefixed data or any other case's data.
 */
export async function deleteCaseWorkspace(
  caseId: string,
  deps: WorkspaceDeps = {}
): Promise<boolean> {
  const wasActive = getActiveWorkspaceCaseId() === caseId;
  if (wasActive) {
    clearTransientWorkspaceState();
  }

  const deleted = useCasesStore.getState().deleteCase(caseId);
  if (!deleted) return false;

  unbindCaseNativeFile(caseId);
  deleteAllCaseStorageKeys(caseId);
  await deleteCaseImageBlobs(caseId, deps.imageStore ?? rawImageStorage).catch(() => {});
  await deleteCaseDocumentBlobs(caseId, deps.documentStore ?? rawDocumentStorage).catch(() => {});

  if (wasActive) {
    setActiveWorkspaceCaseId(null);
    rehydrateAllCaseStores();
    resetSaveStatus();
  }

  return true;
}

/**
 * Exports a single independent case as a `.beboard` archive.
 */
export async function exportCaseWorkspace(
  caseId: string,
  deps: WorkspaceDeps & { download?: boolean } = {}
): Promise<{ ok: boolean; exported?: ExportedBeboardProject; error?: string }> {
  const casesState = useCasesStore.getState();
  const record = casesState.cases.find((c) => c.id === caseId);
  if (!record) return { ok: false, error: 'Case not found.' };

  if (getActiveWorkspaceCaseId() === caseId) {
    flushPendingWorkspaceEdits();
  }

  try {
    const exported = await exportCaseToBeboard(record, deps);
    if (deps.download !== false && typeof document !== 'undefined') {
      triggerBeboardDownload(exported.blob, exported.fileName);
    }
    useCasesStore.setState({
      statusMessage: `Exported "${record.name}" as ${exported.fileName}.`,
    });
    return { ok: true, exported };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not export project.';
    markSaveFailed(msg);
    return { ok: false, error: msg };
  }
}

/**
 * Validates and imports a `.beboard` archive into a brand-new independent case workspace.
 * Returns `duplicateDetected: true` when an existing case shares the archive's projectId
 * unless `duplicatePolicy` is supplied.
 */
export async function importBeboardWorkspace(
  bytes: Uint8Array,
  options: {
    duplicatePolicy?: DuplicateProjectPolicy;
    imageStore?: ImageBlobStore;
    documentStore?: DocumentBlobStore;
  } = {}
): Promise<ProjectImportResult> {
  try {
    const parsed = await parseBeboardProject(bytes);
    const casesState = useCasesStore.getState();
    const res = await importParsedBeboardProject(parsed, {
      existingCases: casesState.cases,
      duplicatePolicy: options.duplicatePolicy,
      imageStore: options.imageStore ?? rawImageStorage,
      documentStore: options.documentStore ?? rawDocumentStorage,
    });

    if (!res.ok || !res.caseId || !res.caseName) {
      return res;
    }

    const now = Date.now();
    const registered: CaseRecord = {
      id: res.caseId,
      name: res.caseName,
      description: parsed.caseData.description,
      createdAt: parsed.caseData.createdAt || now,
      updatedAt: now,
      lastOpenedAt: now,
      isFavorite: parsed.caseData.isFavorite,
      status: parsed.caseData.status,
    };

    useCasesStore.getState().registerCaseRecord(registered);
    const warnSuffix =
      res.missingAssets && res.missingAssets.length > 0
        ? ` (${res.missingAssets.length} missing asset(s) noted)`
        : '';
    useCasesStore.setState({
      statusMessage: `Imported "${registered.name}"${warnSuffix}.`,
    });
    return res;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not import project file.',
    };
  }
}

/**
 * Runs idempotent legacy migration into a brand-new case created specifically for
 * pre-Task-02 board data (never deletes legacy keys or overwrites existing cases).
 */
export async function migrateLegacyIntoNewCase(
  caseName = 'Imported Local Board',
  deps: WorkspaceDeps = {}
): Promise<{ ok: boolean; caseRecord?: CaseRecord; error?: string }> {
  const casesState = useCasesStore.getState();
  const safeName = validateCaseName(caseName, casesState.cases)
    ? makeDuplicateCaseName(caseName, casesState.cases)
    : caseName;

  const created = casesState.createCase(
    safeName,
    'Preserved from your previous single local board.'
  );
  if (!created.ok || !created.caseRecord) {
    return { ok: false, error: created.error ?? 'Could not create migration case.' };
  }

  const res = await migrateLegacyDataToCase(created.caseRecord.id, {
    imageStore: deps.imageStore ?? rawImageStorage,
    documentStore: deps.documentStore ?? rawDocumentStorage,
  });

  if (!res.ok) {
    useCasesStore.getState().deleteCase(created.caseRecord.id);
    return { ok: false, error: res.error ?? 'Legacy migration failed.' };
  }

  useCasesStore.setState({
    statusMessage: `Preserved existing board into "${created.caseRecord.name}".`,
  });
  return { ok: true, caseRecord: created.caseRecord };
}

/**
 * Runs idempotent legacy migration into an existing EMPTY case (never overwrites non-empty data).
 */
export async function migrateLegacyIntoExistingCase(
  targetCaseId: string,
  deps: WorkspaceDeps = {}
): Promise<{ ok: boolean; error?: string; blockedByExistingData?: boolean }> {
  const casesState = useCasesStore.getState();
  const target = casesState.cases.find((c) => c.id === targetCaseId);
  if (!target) return { ok: false, error: 'Target case not found.' };

  const res = await migrateLegacyDataToCase(targetCaseId, {
    imageStore: deps.imageStore ?? rawImageStorage,
    documentStore: deps.documentStore ?? rawDocumentStorage,
  });
  if (!res.ok) {
    return {
      ok: false,
      error: res.error,
      blockedByExistingData: res.blockedByExistingData,
    };
  }

  if (getActiveWorkspaceCaseId() === targetCaseId) {
    rehydrateAllCaseStores();
  }

  useCasesStore.setState({
    statusMessage: `Migrated existing board into "${target.name}".`,
  });
  return { ok: true };
}
