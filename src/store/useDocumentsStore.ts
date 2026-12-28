import { create } from 'zustand';
import type { BoardBounds } from '../types/board';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  DOCUMENTS_STORAGE_KEY,
  DOC_DEFAULT_ASPECT_HW,
  DOC_MAX_ASPECT_HW,
  DOC_MAX_WIDTH,
  DOC_MIN_ASPECT_HW,
  MAX_DOCUMENT_FILES,
  MAX_PDF_FILE_BYTES,
  MAX_PDF_PAGES,
  MAX_PINNED_DOCUMENT_STACKS,
  MAX_STACK_PAGES,
  PINNED_DOCS_STORAGE_KEY,
  type DocumentFile,
  type PinnedDocument,
} from '../types/document';
import {
  clampDocumentResizeToBoard,
  clampDocumentTitle,
  clampDocumentToBoard,
  clampSheetRatioHW,
  computeDefaultDocumentWidthForBoard,
  findDocumentSpawnPosition,
} from '../utils/documentBounds';
import {
  type DocumentBlobStore,
  checkDocumentStorageHeadroom,
  cleanupOrphanDocumentBlobs,
  defaultDocumentStorage,
} from '../utils/documentStorage';
import {
  RAISE_ON_INTERACT,
  allocateDuplicateLayerZ,
  allocateTopLayerZ,
  registerLayerStoreAdapter,
} from '../utils/layerOrder';
import {
  allocateNextZIndex,
  notifyItemDeleted,
  peekZOrderWatermark,
  syncZOrderWatermark,
} from '../utils/zOrder';
import { emitConnectorObjectChanged } from '../utils/connectorAnchors';
import { useDocumentFlipStore } from './useDocumentFlipStore';

export interface ParsedDocumentFilesResult {
  files: DocumentFile[];
  parsedOk: boolean;
}

export interface ParsedPinnedDocsResult {
  pinnedDocs: PinnedDocument[];
  parsedOk: boolean;
}

export function loadDocumentFilesFromStorage(): ParsedDocumentFilesResult {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { files: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(DOCUMENTS_STORAGE_KEY);
    if (raw === null) {
      return { files: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { files: [], parsedOk: false };
    }

    const valid: DocumentFile[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (
        typeof obj.id !== 'string' ||
        obj.id.length === 0 ||
        seenIds.has(obj.id) ||
        typeof obj.title !== 'string' ||
        typeof obj.pageCount !== 'number' ||
        !Number.isInteger(obj.pageCount) ||
        obj.pageCount < 1 ||
        obj.pageCount > MAX_PDF_PAGES ||
        typeof obj.byteSize !== 'number' ||
        !Number.isFinite(obj.byteSize) ||
        obj.byteSize <= 0 ||
        obj.byteSize > MAX_PDF_FILE_BYTES ||
        typeof obj.createdAt !== 'number' ||
        !Number.isFinite(obj.createdAt)
      ) {
        continue;
      }

      seenIds.add(obj.id);
      valid.push({
        id: obj.id,
        title: clampDocumentTitle(obj.title) || 'Untitled PDF',
        pageCount: obj.pageCount,
        byteSize: obj.byteSize,
        createdAt: obj.createdAt,
      });

      if (valid.length >= MAX_DOCUMENT_FILES) break;
    }

    return { files: valid, parsedOk: true };
  } catch {
    return { files: [], parsedOk: false };
  }
}

export function sanitizePinnedPages(rawPages: unknown, maxPageNumber?: number): number[] | null {
  if (!Array.isArray(rawPages)) return null;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const p of rawPages) {
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 1 || p > MAX_PDF_PAGES) {
      return null;
    }
    if (maxPageNumber !== undefined && p > maxPageNumber) {
      return null;
    }
    if (!seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  }
  if (out.length < 1 || out.length > MAX_STACK_PAGES) return null;
  return out;
}

export function loadPinnedDocumentsFromStorage(): ParsedPinnedDocsResult {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { pinnedDocs: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(PINNED_DOCS_STORAGE_KEY);
    if (raw === null) {
      return { pinnedDocs: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { pinnedDocs: [], parsedOk: false };
    }

    const valid: PinnedDocument[] = [];
    const seenIds = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const cleanPages = sanitizePinnedPages(obj.pages);
      if (
        typeof obj.id !== 'string' ||
        obj.id.length === 0 ||
        seenIds.has(obj.id) ||
        typeof obj.documentId !== 'string' ||
        obj.documentId.length === 0 ||
        !cleanPages ||
        typeof obj.x !== 'number' ||
        !Number.isFinite(obj.x) ||
        typeof obj.y !== 'number' ||
        !Number.isFinite(obj.y) ||
        typeof obj.width !== 'number' ||
        !Number.isFinite(obj.width) ||
        obj.width < 0.4 ||
        obj.width > DOC_MAX_WIDTH ||
        typeof obj.rotation !== 'number' ||
        !Number.isFinite(obj.rotation) ||
        typeof obj.zIndex !== 'number' ||
        !Number.isFinite(obj.zIndex) ||
        typeof obj.createdAt !== 'number' ||
        !Number.isFinite(obj.createdAt)
      ) {
        continue;
      }

      const rawRatio =
        typeof obj.firstPageAspect === 'number' && Number.isFinite(obj.firstPageAspect)
          ? obj.firstPageAspect
          : DOC_DEFAULT_ASPECT_HW;
      const ratio =
        rawRatio >= DOC_MIN_ASPECT_HW && rawRatio <= DOC_MAX_ASPECT_HW
          ? rawRatio
          : clampSheetRatioHW(rawRatio);

      seenIds.add(obj.id);
      valid.push({
        id: obj.id,
        documentId: obj.documentId,
        pages: cleanPages,
        firstPageAspect: ratio,
        x: obj.x,
        y: obj.y,
        width: obj.width,
        rotation: obj.rotation,
        zIndex: obj.zIndex,
        createdAt: obj.createdAt,
      });

      if (valid.length >= MAX_PINNED_DOCUMENT_STACKS) break;
    }

    syncZOrderWatermark(valid);
    return { pinnedDocs: valid, parsedOk: true };
  } catch {
    return { pinnedDocs: [], parsedOk: false };
  }
}

export function saveDocumentFilesToStorage(files: ReadonlyArray<DocumentFile>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(DOCUMENTS_STORAGE_KEY, JSON.stringify(files));
  } catch {
    return false;
  }
}

export function savePinnedDocsToStorage(docs: ReadonlyArray<PinnedDocument>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(PINNED_DOCS_STORAGE_KEY, JSON.stringify(docs));
  } catch {
    return false;
  }
}

function createUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function randomDocTiltRad(): number {
  const deg = Math.random() * 4 - 2; // -2deg .. +2deg
  return (deg * Math.PI) / 180;
}

let persistedRequested = false;

export type PagePickerSession =
  | {
      mode: 'import';
      documentId: string;
      file: Blob;
      title: string;
      pageCount: number;
      firstPageAspectHW: number;
      thumbBlob: Blob | null;
    }
  | {
      mode: 'library-pin';
      documentId: string;
      title: string;
      pageCount: number;
      firstPageAspectHW: number;
    }
  | {
      mode: 'edit-pages';
      stackId: string;
      documentId: string;
      title: string;
      pageCount: number;
      initialPages: number[];
    };

export interface SaveAndPinParams {
  documentId: string;
  fileBlob: Blob;
  thumbBlob?: Blob | null;
  title: string;
  pageCount: number;
  pages: number[] | null; // null/empty = Save to library only
  firstPageAspectHW: number;
  targetX?: number;
  targetY?: number;
  bounds?: BoardBounds;
  occupiedPositions?: ReadonlyArray<{ x: number; y: number }>;
  storage?: DocumentBlobStore;
}

interface DocumentsStoreState {
  files: DocumentFile[];
  pinnedDocs: PinnedDocument[];
  filesParsedOk: boolean;
  pinnedDocsParsedOk: boolean;
  /** True only when BOTH documents & pinneddocs stores parsed cleanly */
  metadataParsedOk: boolean;

  isDocumentsDialogOpen: boolean;
  pickerSession: PagePickerSession | null;

  selectedDocumentId: string | null;
  draggingDocumentId: string | null;
  resizingDocumentId: string | null;
  confirmDeleteStackId: string | null;
  confirmDeleteFileId: string | null;
  statusMessage: string | null;
  indexedDbUnavailable: boolean;
  missingBlobDocIds: Record<string, true>;

  setStatusMessage: (msg: string | null) => void;
  setIndexedDbUnavailable: (flag: boolean) => void;
  markBlobMissing: (docId: string, missing: boolean) => void;
  openDocumentsDialog: () => void;
  closeDocumentsDialog: () => void;
  openPickerSession: (session: PagePickerSession | null) => void;

  saveDocumentAndMaybePin: (params: SaveAndPinParams) => Promise<{
    savedDocumentId: string | null;
    pinnedStackId: string | null;
  }>;

  pinFromExistingDocument: (
    documentId: string,
    pages: number[],
    firstPageAspectHW: number,
    targetX: number,
    targetY: number,
    bounds: BoardBounds,
    occupiedPositions?: ReadonlyArray<{ x: number; y: number }>
  ) => string | null;

  updateStackPages: (
    stackId: string,
    pages: number[],
    firstPageAspectHW?: number
  ) => boolean;

  renameDocumentFile: (documentId: string, nextTitle: string) => void;

  selectDocument: (stackId: string | null) => void;
  clearDocumentSelection: () => void;
  startDocumentDrag: (stackId: string) => void;
  moveDocumentTo: (stackId: string, x: number, y: number, bounds: BoardBounds) => void;
  endDocumentDrag: () => void;
  nudgeSelectedDocument: (dx: number, dy: number, bounds: BoardBounds) => void;

  startDocumentResize: (stackId: string) => void;
  resizeDocumentTo: (stackId: string, desiredWidth: number, bounds: BoardBounds) => void;
  endDocumentResize: () => void;

  duplicatePinnedStack: (
    stackId: string,
    bounds: BoardBounds,
    occupiedPositions?: ReadonlyArray<{ x: number; y: number }>
  ) => string | null;

  requestDeleteStackConfirm: (stackId: string | null) => void;
  deletePinnedStack: (stackId: string) => void;

  requestDeleteFileConfirm: (docId: string | null) => void;
  deleteDocumentFile: (docId: string, storage?: DocumentBlobStore) => Promise<void>;

  renormalizeZIndices: (map: Map<string, number>) => boolean;
  applyPinnedDocsBatch: (
    pinnedDocs: ReadonlyArray<PinnedDocument>,
    options?: { persist?: boolean }
  ) => boolean;
  hydrateDocuments: () => void;
  runStartupOrphanCleanup: (storage?: DocumentBlobStore) => Promise<string[]>;
}

const initialFilesLoad = loadDocumentFilesFromStorage();
const initialPinnedLoad = loadPinnedDocumentsFromStorage();

export const useDocumentsStore = create<DocumentsStoreState>((set, get) => ({
  files: initialFilesLoad.files,
  pinnedDocs: initialPinnedLoad.pinnedDocs,
  filesParsedOk: initialFilesLoad.parsedOk,
  pinnedDocsParsedOk: initialPinnedLoad.parsedOk,
  metadataParsedOk: initialFilesLoad.parsedOk && initialPinnedLoad.parsedOk,

  isDocumentsDialogOpen: false,
  pickerSession: null,

  selectedDocumentId: null,
  draggingDocumentId: null,
  resizingDocumentId: null,
  confirmDeleteStackId: null,
  confirmDeleteFileId: null,
  statusMessage: null,
  indexedDbUnavailable: false,
  missingBlobDocIds: {},

  setStatusMessage: (msg) => set({ statusMessage: msg }),
  setIndexedDbUnavailable: (flag) => set({ indexedDbUnavailable: flag }),

  markBlobMissing: (docId, missing) =>
    set((s) => {
      if (missing) {
        if (s.missingBlobDocIds[docId]) return s;
        return { missingBlobDocIds: { ...s.missingBlobDocIds, [docId]: true } };
      }
      if (!s.missingBlobDocIds[docId]) return s;
      const copy = { ...s.missingBlobDocIds };
      delete copy[docId];
      return { missingBlobDocIds: copy };
    }),

  openDocumentsDialog: () => set({ isDocumentsDialogOpen: true }),
  closeDocumentsDialog: () => set({ isDocumentsDialogOpen: false }),
  openPickerSession: (session) => set({ pickerSession: session }),

  saveDocumentAndMaybePin: async ({
    documentId,
    fileBlob,
    thumbBlob = null,
    title,
    pageCount,
    pages,
    firstPageAspectHW,
    targetX = 0,
    targetY = 0,
    bounds,
    occupiedPositions = [],
    storage = defaultDocumentStorage,
  }) => {
    const { files, pinnedDocs } = get();
    if (files.length >= MAX_DOCUMENT_FILES) {
      set({
        statusMessage: `Document library is full (${MAX_DOCUMENT_FILES} PDFs maximum).`,
      });
      return { savedDocumentId: null, pinnedStackId: null };
    }

    const wantPin = Array.isArray(pages) && pages.length > 0;
    if (wantPin && pinnedDocs.length >= MAX_PINNED_DOCUMENT_STACKS) {
      set({
        statusMessage: `Board limit reached (${MAX_PINNED_DOCUMENT_STACKS} stacks maximum).`,
      });
      return { savedDocumentId: null, pinnedStackId: null };
    }

    if (!storage.isAvailable()) {
      set({
        indexedDbUnavailable: true,
        statusMessage: 'Could not save the document: browser storage is unavailable.',
      });
      return { savedDocumentId: null, pinnedStackId: null };
    }

    const headroom = await checkDocumentStorageHeadroom(fileBlob.size);
    const createdAt = Date.now();

    // 1) Save original File/Blob (+ optional thumbnail) to IndexedDB FIRST
    try {
      await storage.save(documentId, fileBlob, createdAt);
      if (thumbBlob) {
        await storage.saveThumb(documentId, thumbBlob, createdAt).catch(() => {});
      }
    } catch {
      set({ statusMessage: 'Could not save the document' });
      return { savedDocumentId: null, pinnedStackId: null };
    }

    if (!persistedRequested && typeof navigator !== 'undefined' && navigator.storage?.persist) {
      persistedRequested = true;
      void navigator.storage.persist().catch(() => {});
    }

    const newFile: DocumentFile = {
      id: documentId,
      title: clampDocumentTitle(title) || 'Untitled PDF',
      pageCount: Math.max(1, Math.min(MAX_PDF_PAGES, Math.round(pageCount))),
      byteSize: fileBlob.size,
      createdAt,
    };
    const nextFiles = [...files, newFile];

    // 2) Persist library metadata; rollback IndexedDB blob if metadata write fails
    if (!saveDocumentFilesToStorage(nextFiles)) {
      await storage.delete(documentId).catch(() => {});
      await storage.deleteThumb(documentId).catch(() => {});
      set({ statusMessage: 'Could not save the document' });
      return { savedDocumentId: null, pinnedStackId: null };
    }

    let createdStack: PinnedDocument | null = null;
    let nextPinned = pinnedDocs;

    if (wantPin && bounds) {
      const cleanPages = sanitizePinnedPages(pages, newFile.pageCount) ?? [1];
      const aspect = clampSheetRatioHW(firstPageAspectHW);
      const tilt = randomDocTiltRad();
      const width = computeDefaultDocumentWidthForBoard(bounds, aspect, tilt);
      const pos = findDocumentSpawnPosition(
        targetX,
        targetY,
        width,
        aspect,
        tilt,
        bounds,
        [...occupiedPositions, ...pinnedDocs.map((d) => ({ x: d.x, y: d.y }))]
      );
      createdStack = {
        id: createUid('docstack'),
        documentId,
        pages: cleanPages,
        firstPageAspect: aspect,
        x: pos.x,
        y: pos.y,
        width,
        rotation: tilt,
        zIndex: allocateTopLayerZ(pinnedDocs),
        createdAt,
      };
      nextPinned = [...pinnedDocs, createdStack];

      if (!savePinnedDocsToStorage(nextPinned)) {
        // Keep library file (saved cleanly), notify stack could not persist
        createdStack = null;
        nextPinned = pinnedDocs;
        set({
          files: nextFiles,
          statusMessage: 'Saved PDF to library, but could not save pinned stack.',
        });
        return { savedDocumentId: documentId, pinnedStackId: null };
      }
    }

    set({
      files: nextFiles,
      pinnedDocs: nextPinned,
      selectedDocumentId: createdStack ? createdStack.id : get().selectedDocumentId,
      statusMessage: headroom.lowSpace
        ? 'Storage space is running low on this device.'
        : null,
    });

    return {
      savedDocumentId: documentId,
      pinnedStackId: createdStack ? createdStack.id : null,
    };
  },

  pinFromExistingDocument: (
    documentId,
    pages,
    firstPageAspectHW,
    targetX,
    targetY,
    bounds,
    occupiedPositions = []
  ) => {
    const { files, pinnedDocs } = get();
    const doc = files.find((f) => f.id === documentId);
    if (!doc) return null;

    if (pinnedDocs.length >= MAX_PINNED_DOCUMENT_STACKS) {
      set({
        statusMessage: `Board limit reached (${MAX_PINNED_DOCUMENT_STACKS} stacks maximum).`,
      });
      return null;
    }

    const cleanPages = sanitizePinnedPages(pages, doc.pageCount);
    if (!cleanPages) return null;

    const aspect = clampSheetRatioHW(firstPageAspectHW);
    const tilt = randomDocTiltRad();
    const width = computeDefaultDocumentWidthForBoard(bounds, aspect, tilt);
    const pos = findDocumentSpawnPosition(
      targetX,
      targetY,
      width,
      aspect,
      tilt,
      bounds,
      [...occupiedPositions, ...pinnedDocs.map((d) => ({ x: d.x, y: d.y }))]
    );

    const stackId = createUid('docstack');
    const stack: PinnedDocument = {
      id: stackId,
      documentId,
      pages: cleanPages,
      firstPageAspect: aspect,
      x: pos.x,
      y: pos.y,
      width,
      rotation: tilt,
      zIndex: allocateTopLayerZ(pinnedDocs),
      createdAt: Date.now(),
    };

    const nextPinned = [...pinnedDocs, stack];
    if (!savePinnedDocsToStorage(nextPinned)) {
      set({
        statusMessage: 'Could not save pinned stack: browser storage is unavailable or full.',
      });
      return null;
    }
    set({
      pinnedDocs: nextPinned,
      selectedDocumentId: stackId,
      statusMessage: null,
    });
    return stackId;
  },

  updateStackPages: (stackId, pages, firstPageAspectHW) => {
    const { pinnedDocs, files } = get();
    const target = pinnedDocs.find((d) => d.id === stackId);
    if (!target) {
      set({ statusMessage: 'Could not find the document stack to update.' });
      return false;
    }
    const doc = files.find((f) => f.id === target.documentId);
    const cleanPages = sanitizePinnedPages(pages, doc?.pageCount);
    if (!cleanPages) {
      set({ statusMessage: 'Selected page list is invalid for this document.' });
      return false;
    }

    const nextAspect =
      firstPageAspectHW !== undefined &&
      Number.isFinite(firstPageAspectHW) &&
      firstPageAspectHW > 0
        ? clampSheetRatioHW(firstPageAspectHW)
        : target.firstPageAspect;

    const nextPinned = pinnedDocs.map((d) =>
      d.id === stackId
        ? { ...d, pages: cleanPages, firstPageAspect: nextAspect }
        : d
    );
    if (!savePinnedDocsToStorage(nextPinned)) {
      set({
        statusMessage: 'Could not save updated pages: browser storage is unavailable or full.',
      });
      return false;
    }
    useDocumentFlipStore.getState().resetFlipState(stackId);
    set({ pinnedDocs: nextPinned, statusMessage: null });
    return true;
  },

  renameDocumentFile: (documentId, nextTitle) => {
    const clean = clampDocumentTitle(nextTitle);
    if (!clean) return;
    const nextFiles = get().files.map((f) =>
      f.id === documentId ? { ...f, title: clean } : f
    );
    saveDocumentFilesToStorage(nextFiles);
    set({ files: nextFiles });
  },

  selectDocument: (stackId) => {
    if (!stackId) {
      set({ selectedDocumentId: null });
      return;
    }
    const { pinnedDocs } = get();
    const target = pinnedDocs.find((d) => d.id === stackId);
    if (!target) return;
    if (!RAISE_ON_INTERACT || target.zIndex >= peekZOrderWatermark()) {
      set({ selectedDocumentId: stackId });
      return;
    }
    const topZ = allocateNextZIndex(pinnedDocs);
    const nextPinned = pinnedDocs.map((d) =>
      d.id === stackId ? { ...d, zIndex: topZ } : d
    );
    savePinnedDocsToStorage(nextPinned);
    set({ pinnedDocs: nextPinned, selectedDocumentId: stackId });
  },

  clearDocumentSelection: () => set({ selectedDocumentId: null }),

  startDocumentDrag: (stackId) => {
    const { pinnedDocs } = get();
    const target = pinnedDocs.find((d) => d.id === stackId);
    if (!target) return;

    if (!RAISE_ON_INTERACT) {
      set({
        selectedDocumentId: stackId,
        draggingDocumentId: stackId,
      });
      return;
    }

    const nextPinned =
      target.zIndex >= peekZOrderWatermark()
        ? pinnedDocs
        : (() => {
            const topZ = allocateNextZIndex(pinnedDocs);
            return pinnedDocs.map((d) =>
              d.id === stackId ? { ...d, zIndex: topZ } : d
            );
          })();

    set({
      pinnedDocs: nextPinned,
      selectedDocumentId: stackId,
      draggingDocumentId: stackId,
    });
  },

  moveDocumentTo: (stackId, x, y, bounds) => {
    const target = get().pinnedDocs.find((d) => d.id === stackId);
    if (!target) return;
    const clamped = clampDocumentToBoard(
      x,
      y,
      target.width,
      target.firstPageAspect,
      target.rotation,
      bounds
    );
    set((s) => ({
      pinnedDocs: s.pinnedDocs.map((d) =>
        d.id === stackId ? { ...d, x: clamped.x, y: clamped.y } : d
      ),
    }));
    emitConnectorObjectChanged('document', stackId);
  },

  endDocumentDrag: () => {
    const { draggingDocumentId, pinnedDocs } = get();
    if (!draggingDocumentId) return;
    savePinnedDocsToStorage(pinnedDocs);
    set({ draggingDocumentId: null });
  },

  nudgeSelectedDocument: (dx, dy, bounds) => {
    const { selectedDocumentId, pinnedDocs } = get();
    if (!selectedDocumentId) return;
    const target = pinnedDocs.find((d) => d.id === selectedDocumentId);
    if (!target) return;
    const clamped = clampDocumentToBoard(
      target.x + dx,
      target.y + dy,
      target.width,
      target.firstPageAspect,
      target.rotation,
      bounds
    );
    const nextPinned = pinnedDocs.map((d) =>
      d.id === selectedDocumentId ? { ...d, x: clamped.x, y: clamped.y } : d
    );
    savePinnedDocsToStorage(nextPinned);
    set({ pinnedDocs: nextPinned });
    emitConnectorObjectChanged('document', selectedDocumentId);
  },

  startDocumentResize: (stackId) => {
    set({
      resizingDocumentId: stackId,
      selectedDocumentId: stackId,
    });
  },

  resizeDocumentTo: (stackId, desiredWidth, bounds) => {
    const target = get().pinnedDocs.find((d) => d.id === stackId);
    if (!target) return;
    const clamped = clampDocumentResizeToBoard(
      desiredWidth,
      target.x,
      target.y,
      target.firstPageAspect,
      target.rotation,
      bounds
    );
    set((s) => ({
      pinnedDocs: s.pinnedDocs.map((d) =>
        d.id === stackId
          ? { ...d, width: clamped.width, x: clamped.x, y: clamped.y }
          : d
      ),
    }));
    emitConnectorObjectChanged('document', stackId);
  },

  endDocumentResize: () => {
    const { resizingDocumentId, pinnedDocs } = get();
    if (!resizingDocumentId) return;
    savePinnedDocsToStorage(pinnedDocs);
    set({ resizingDocumentId: null });
  },

  duplicatePinnedStack: (stackId, bounds, occupiedPositions = []) => {
    const { pinnedDocs } = get();
    const orig = pinnedDocs.find((d) => d.id === stackId);
    if (!orig) return null;

    if (pinnedDocs.length >= MAX_PINNED_DOCUMENT_STACKS) {
      set({
        statusMessage: `Board limit reached (${MAX_PINNED_DOCUMENT_STACKS} stacks maximum).`,
      });
      return null;
    }

    const tilt = randomDocTiltRad();
    const pos = findDocumentSpawnPosition(
      orig.x + 0.7,
      orig.y - 0.7,
      orig.width,
      orig.firstPageAspect,
      tilt,
      bounds,
      [...occupiedPositions, ...pinnedDocs.map((d) => ({ x: d.x, y: d.y }))]
    );

    const copyId = createUid('docstack');
    const copy: PinnedDocument = {
      ...orig,
      id: copyId,
      pages: [...orig.pages],
      x: pos.x,
      y: pos.y,
      rotation: tilt,
      zIndex: allocateDuplicateLayerZ('document', stackId, pinnedDocs),
      createdAt: Date.now(),
    };

    const refreshedPinned = get().pinnedDocs;
    const nextPinned = [...refreshedPinned, copy];
    savePinnedDocsToStorage(nextPinned);
    set({
      pinnedDocs: nextPinned,
      selectedDocumentId: copyId,
      confirmDeleteStackId: null,
    });
    return copyId;
  },

  requestDeleteStackConfirm: (stackId) => set({ confirmDeleteStackId: stackId }),

  deletePinnedStack: (stackId) => {
    const {
      pinnedDocs,
      selectedDocumentId,
      draggingDocumentId,
      resizingDocumentId,
      confirmDeleteStackId,
    } = get();

    const exists = pinnedDocs.some((d) => d.id === stackId);
    if (!exists) return;

    const remaining = pinnedDocs.filter((d) => d.id !== stackId);
    savePinnedDocsToStorage(remaining);
    useDocumentFlipStore.getState().resetFlipState(stackId);
    set({
      pinnedDocs: remaining,
      selectedDocumentId: selectedDocumentId === stackId ? null : selectedDocumentId,
      draggingDocumentId: draggingDocumentId === stackId ? null : draggingDocumentId,
      resizingDocumentId: resizingDocumentId === stackId ? null : resizingDocumentId,
      confirmDeleteStackId: confirmDeleteStackId === stackId ? null : confirmDeleteStackId,
    });
    notifyItemDeleted('document', stackId);
  },

  requestDeleteFileConfirm: (docId) => set({ confirmDeleteFileId: docId }),

  deleteDocumentFile: async (docId, storage = defaultDocumentStorage) => {
    const {
      files,
      pinnedDocs,
      selectedDocumentId,
      draggingDocumentId,
      resizingDocumentId,
      confirmDeleteStackId,
      confirmDeleteFileId,
      pickerSession,
    } = get();

    const removedStacks = pinnedDocs.filter((d) => d.documentId === docId);
    const removedStackIds = new Set(removedStacks.map((d) => d.id));
    const remainingFiles = files.filter((f) => f.id !== docId);
    const remainingPinned = pinnedDocs.filter((d) => d.documentId !== docId);

    saveDocumentFilesToStorage(remainingFiles);
    savePinnedDocsToStorage(remainingPinned);

    for (const st of removedStacks) {
      useDocumentFlipStore.getState().resetFlipState(st.id);
    }

    set({
      files: remainingFiles,
      pinnedDocs: remainingPinned,
      selectedDocumentId:
        selectedDocumentId && removedStackIds.has(selectedDocumentId)
          ? null
          : selectedDocumentId,
      draggingDocumentId:
        draggingDocumentId && removedStackIds.has(draggingDocumentId)
          ? null
          : draggingDocumentId,
      resizingDocumentId:
        resizingDocumentId && removedStackIds.has(resizingDocumentId)
          ? null
          : resizingDocumentId,
      confirmDeleteStackId:
        confirmDeleteStackId && removedStackIds.has(confirmDeleteStackId)
          ? null
          : confirmDeleteStackId,
      confirmDeleteFileId: confirmDeleteFileId === docId ? null : confirmDeleteFileId,
      pickerSession:
        pickerSession && pickerSession.documentId === docId ? null : pickerSession,
    });

    for (const st of removedStacks) {
      notifyItemDeleted('document', st.id);
    }

    if (storage.isAvailable()) {
      await storage.delete(docId).catch(() => {});
      await storage.deleteThumb(docId).catch(() => {});
    }
  },

  renormalizeZIndices: (map) => {
    const { pinnedDocs } = get();
    let changed = false;
    const nextPinned = pinnedDocs.map((d) => {
      const nextZ = map.get(d.id);
      if (nextZ !== undefined && nextZ !== d.zIndex) {
        changed = true;
        return { ...d, zIndex: nextZ };
      }
      return d;
    });
    if (changed) {
      const saved = savePinnedDocsToStorage(nextPinned);
      if (!saved) return false;
      set({ pinnedDocs: nextPinned });
    }
    return true;
  },

  applyPinnedDocsBatch: (pinnedDocs, options) => {
    const nextPinned = pinnedDocs.map((d) => ({
      ...d,
      pages: d.pages.slice(),
    }));
    if (options?.persist !== false) {
      if (!savePinnedDocsToStorage(nextPinned)) return false;
    }
    set({ pinnedDocs: nextPinned });
    return true;
  },

  hydrateDocuments: () => {
    const filesLoad = loadDocumentFilesFromStorage();
    const pinnedLoad = loadPinnedDocumentsFromStorage();
    set({
      files: filesLoad.files,
      pinnedDocs: pinnedLoad.pinnedDocs,
      filesParsedOk: filesLoad.parsedOk,
      pinnedDocsParsedOk: pinnedLoad.parsedOk,
      metadataParsedOk: filesLoad.parsedOk && pinnedLoad.parsedOk,
      selectedDocumentId: null,
      draggingDocumentId: null,
      resizingDocumentId: null,
      isDocumentsDialogOpen: false,
      pickerSession: null,
      confirmDeleteStackId: null,
      confirmDeleteFileId: null,
      statusMessage: null,
      missingBlobDocIds: {},
    });
  },

  runStartupOrphanCleanup: async (storage = defaultDocumentStorage) => {
    const { files, filesParsedOk } = get();
    return cleanupOrphanDocumentBlobs(storage, files, filesParsedOk);
  },
}));

registerLayerStoreAdapter({
  kind: 'document',
  getItems: () => useDocumentsStore.getState().pinnedDocs,
  applyZMap: (map) => useDocumentsStore.getState().renormalizeZIndices(map),
  getSelectedId: () => useDocumentsStore.getState().selectedDocumentId,
  selectItem: (id) => useDocumentsStore.getState().selectDocument(id),
});
