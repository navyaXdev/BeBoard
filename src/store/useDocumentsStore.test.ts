import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist/build/pdf.worker.mjs?url', () => ({ default: '/mock-worker.mjs' }));

import { DEFAULT_BOUNDS, MIN_BOARD_HEIGHT, MIN_BOARD_WIDTH } from '../types/board';
import {
  DOCUMENTS_STORAGE_KEY,
  DOC_BOARD_MARGIN,
  DOC_MAX_ASPECT_HW,
  DOC_MIN_ASPECT_HW,
  PINNED_DOCS_STORAGE_KEY,
  type PinnedDocument,
} from '../types/document';
import { NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
import { ROPES_STORAGE_KEY } from '../types/rope';
import {
  clampDocumentResizeToBoard,
  clampDocumentToBoard,
  clampSheetRatioHW,
  computeDefaultDocumentWidthForBoard,
  createDocumentClickController,
  getDocumentRotatedExtents,
} from '../utils/documentBounds';
import {
  DOC_ORPHAN_GRACE_MS,
  type DocumentBlobStore,
  cleanupOrphanDocumentBlobs,
} from '../utils/documentStorage';
import { clampBoundsForItems } from '../utils/photoBounds';
import { computeDocumentPinAnchor } from '../utils/connectables';
import { useBoardStore } from './useBoardStore';
import {
  DEFAULT_STACK_FLIP_STATE,
  computeNextFlipState,
  computePrevFlipState,
  useDocumentFlipStore,
} from './useDocumentFlipStore';
import {
  loadDocumentFilesFromStorage,
  loadPinnedDocumentsFromStorage,
  useDocumentsStore,
} from './useDocumentsStore';
import { NOTES_STORAGE_KEY, useNotesStore } from './useNotesStore';
import { PHOTOS_STORAGE_KEY } from '../types/photo';
import { usePhotosStore } from './usePhotosStore';
import { ensureRopesCascadeSubscription, useRopesStore } from './useRopesStore';

function installMockLocalStorage(initial: Record<string, string> = {}): Record<string, string> {
  const store: Record<string, string> = { ...initial };
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = String(v);
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
  };
  return store;
}

class FakeDocumentBlobStore implements DocumentBlobStore {
  pdfs = new Map<string, { blob: Blob; createdAt: number }>();
  thumbs = new Map<string, { blob: Blob; createdAt: number }>();
  available = true;
  failNextSave = false;

  isAvailable() {
    return this.available;
  }
  async save(id: string, blob: Blob, createdAt = Date.now()) {
    if (!this.available || this.failNextSave) {
      this.failNextSave = false;
      throw new Error('IndexedDB write blocked');
    }
    this.pdfs.set(id, { blob, createdAt });
  }
  async load(id: string) {
    return this.pdfs.get(id)?.blob ?? null;
  }
  async delete(id: string) {
    this.pdfs.delete(id);
  }
  async listIds() {
    return Array.from(this.pdfs.keys());
  }
  async listRecords() {
    return Array.from(this.pdfs.entries()).map(([id, rec]) => ({
      id,
      createdAt: rec.createdAt,
    }));
  }
  async saveThumb(id: string, blob: Blob, createdAt = Date.now()) {
    this.thumbs.set(id, { blob, createdAt });
  }
  async loadThumb(id: string) {
    return this.thumbs.get(id)?.blob ?? null;
  }
  async deleteThumb(id: string) {
    this.thumbs.delete(id);
  }
  async listThumbRecords() {
    return Array.from(this.thumbs.entries()).map(([id, rec]) => ({
      id,
      createdAt: rec.createdAt,
    }));
  }
}

describe('Documents metadata, bounds, flip state, storage safety & rope integration', () => {
  beforeEach(() => {
    installMockLocalStorage();
    ensureRopesCascadeSubscription();
    useBoardStore.setState({ bounds: { ...DEFAULT_BOUNDS } });
    useNotesStore.setState({ notes: [], metadataParsedOk: true });
    usePhotosStore.setState({ photos: [], metadataParsedOk: true });
    useDocumentsStore.setState({
      files: [],
      pinnedDocs: [],
      filesParsedOk: true,
      pinnedDocsParsedOk: true,
      metadataParsedOk: true,
      selectedDocumentId: null,
      draggingDocumentId: null,
      resizingDocumentId: null,
      confirmDeleteStackId: null,
      confirmDeleteFileId: null,
      statusMessage: null,
    });
    useDocumentFlipStore.setState({ byStackId: {} });
    useRopesStore.setState({ ropes: [], metadataParsedOk: true, pendingFrom: null });
  });

  it('validates document library and pinned stack metadata, dropping only invalid entries', () => {
    installMockLocalStorage({
      [DOCUMENTS_STORAGE_KEY]: 'bad-json{{{',
      [PINNED_DOCS_STORAGE_KEY]: 'not-array',
    });
    expect(loadDocumentFilesFromStorage().parsedOk).toBe(false);
    expect(loadPinnedDocumentsFromStorage().parsedOk).toBe(false);

    installMockLocalStorage({
      [DOCUMENTS_STORAGE_KEY]: JSON.stringify([
        {
          id: 'doc-valid',
          title: 'Case File Alpha',
          pageCount: 12,
          byteSize: 20480,
          createdAt: 1000,
        },
        {
          id: 'doc-overpages',
          title: 'Too Long',
          pageCount: 400, // > 300 -> drop!
          byteSize: 20480,
          createdAt: 1001,
        },
      ]),
      [PINNED_DOCS_STORAGE_KEY]: JSON.stringify([
        {
          id: 'stack-valid',
          documentId: 'doc-valid',
          pages: [3, 1, 2],
          firstPageAspect: 1.4,
          x: 0,
          y: 0,
          width: 3.4,
          rotation: 0.01,
          zIndex: 4,
          createdAt: 1002,
        },
        {
          id: 'stack-empty',
          documentId: 'doc-valid',
          pages: [], // 0 pages -> drop!
          firstPageAspect: 1.4,
          x: 0,
          y: 0,
          width: 3.4,
          rotation: 0,
          zIndex: 5,
          createdAt: 1003,
        },
      ]),
    });

    const fRes = loadDocumentFilesFromStorage();
    const pRes = loadPinnedDocumentsFromStorage();
    expect(fRes.parsedOk).toBe(true);
    expect(fRes.files.map((f) => f.id)).toEqual(['doc-valid']);
    expect(pRes.parsedOk).toBe(true);
    expect(pRes.pinnedDocs.map((d) => d.id)).toEqual(['stack-valid']);
  });

  it('clamps extreme sheet ratios [0.4..2.5], accounts for top manila tab on 8x5 boards, and clamps board resize & keeps fixed world coordinates', () => {
    expect(clampSheetRatioHW(10)).toBe(DOC_MAX_ASPECT_HW);
    expect(clampSheetRatioHW(0.05)).toBe(DOC_MIN_ASPECT_HW);

    const smallBounds = {
      left: -MIN_BOARD_WIDTH / 2,
      right: MIN_BOARD_WIDTH / 2,
      top: MIN_BOARD_HEIGHT / 2,
      bottom: -MIN_BOARD_HEIGHT / 2,
    };

    // Extreme tall stack spawned on 8x5 shrinks so sheet + top tab never overlap the frame
    const spawnW = computeDefaultDocumentWidthForBoard(smallBounds, 2.5, 0.03);
    expect(spawnW).toBeLessThan(3.4);
    const clampedPos = clampDocumentToBoard(0, 10, spawnW, 2.5, 0.03, smallBounds);
    const ext = getDocumentRotatedExtents(spawnW, 2.5, 0.03);
    expect(clampedPos.y + ext.maxDY).toBeLessThanOrEqual(
      smallBounds.top - DOC_BOARD_MARGIN + 1e-4
    );
    expect(clampedPos.y + ext.minDY).toBeGreaterThanOrEqual(
      smallBounds.bottom + DOC_BOARD_MARGIN - 1e-4
    );

    const scaled = clampDocumentResizeToBoard(9.0, 0, 0, 2.5, 0.02, smallBounds);
    expect(scaled.width).toBeLessThanOrEqual(8.0);
    const scaledExt = getDocumentRotatedExtents(scaled.width, 2.5, 0.02);
    expect(scaled.y + scaledExt.maxDY).toBeLessThanOrEqual(
      smallBounds.top - DOC_BOARD_MARGIN + 1e-4
    );

    // Combined clamp: board resize cannot shrink past notes + photos + stacks; resizing never moves stack x, y
    const docStack: PinnedDocument = {
      id: 'st-1',
      documentId: 'doc-1',
      pages: [1],
      firstPageAspect: 1.4,
      x: 4.5,
      y: 1.5,
      width: 3.4,
      rotation: 0.02,
      zIndex: 3,
      createdAt: 100,
    };
    const note: StickyNote = {
      id: 'n-1',
      text: 'Test',
      color: 'yellow',
      x: -5,
      y: -1,
      rotation: 0,
      zIndex: 1,
      createdAt: 10,
      ...NEW_NOTE_FORMAT,
      runs: [],
      blocks: [{ type: 'text', checked: false }],
    };
    const photo: PinnedPhoto = {
      id: 'p-1',
      imageId: 'i-1',
      caption: '',
      x: 0,
      y: -2,
      width: 2.5,
      aspect: 1.33,
      rotation: 0,
      zIndex: 2,
      createdAt: 20,
    };

    useDocumentsStore.setState({ pinnedDocs: [docStack] });
    useNotesStore.setState({ notes: [note] });
    usePhotosStore.setState({ photos: [photo] });

    const shrunk = clampBoundsForItems(
      { left: -4, right: 4, top: 2.5, bottom: -2.5 },
      [note],
      [photo],
      undefined,
      [docStack]
    );
    const stExt = getDocumentRotatedExtents(docStack.width, docStack.firstPageAspect, docStack.rotation);
    expect(shrunk.top).toBeGreaterThanOrEqual(docStack.y + stExt.maxDY + DOC_BOARD_MARGIN);
    expect(shrunk.right).toBeGreaterThanOrEqual(docStack.x + stExt.maxDX + DOC_BOARD_MARGIN);

    // Resizing the board outwards/inwards leaves stack world coordinates untouched
    useBoardStore.getState().setDimensions(24, 14);
    expect(useDocumentsStore.getState().pinnedDocs[0].x).toBe(4.5);
    expect(useDocumentsStore.getState().pinnedDocs[0].y).toBe(1.5);
  });

  it('enforces flip state bounds, ignores extra clicks while animating, and resets on page edit', () => {
    let st = DEFAULT_STACK_FLIP_STATE;
    expect(computePrevFlipState(st, 3, false).didStart).toBe(false); // No wrap at first page

    const step1 = computeNextFlipState(st, 3, false, 100);
    expect(step1.didStart).toBe(true);
    expect(step1.next.pageIndex).toBe(1);
    expect(step1.next.animating).toBe(true);
    st = step1.next;

    // Extra clicks while animating must be ignored
    expect(computeNextFlipState(st, 3, false, 200).didStart).toBe(false);
    expect(computePrevFlipState(st, 3, false, 200).didStart).toBe(false);

    // Reduced motion swaps instantly
    const instant = computeNextFlipState({ ...st, animating: false }, 3, true);
    expect(instant.didStart).toBe(true);
    expect(instant.next.animating).toBe(false);
    expect(instant.next.pageIndex).toBe(2);

    // No wrap past last page
    expect(computeNextFlipState(instant.next, 3, false).didStart).toBe(false);

    // Changing pages resets flip index to 0
    useDocumentsStore.setState({
      files: [{ id: 'doc-1', title: 'Case', pageCount: 5, byteSize: 500, createdAt: 1 }],
      pinnedDocs: [
        {
          id: 'st-flip',
          documentId: 'doc-1',
          pages: [1, 2, 3],
          firstPageAspect: 1.4,
          x: 0,
          y: 0,
          width: 3.4,
          rotation: 0,
          zIndex: 1,
          createdAt: 1,
        },
      ],
    });
    useDocumentFlipStore.setState({
      byStackId: { 'st-flip': { ...instant.next } },
    });
    useDocumentsStore.getState().updateStackPages('st-flip', [4, 5], 1.4);
    expect(useDocumentFlipStore.getState().byStackId['st-flip']).toBeUndefined();
  });

  it('persists blobs atomically with rollback, keeps exact byte size, and obeys 10-min orphan rules', async () => {
    const fakeStore = new FakeDocumentBlobStore();
    const rawPdf = new Blob([new Uint8Array(4096).fill(0x25)], {
      type: 'application/pdf',
    });

    // Save failure rolls back / writes nothing when IndexedDB fails
    fakeStore.failNextSave = true;
    const failedRes = await useDocumentsStore.getState().saveDocumentAndMaybePin({
      documentId: 'doc-fail',
      fileBlob: rawPdf,
      title: 'Broken Save',
      pageCount: 2,
      pages: [1],
      firstPageAspectHW: 1.4,
      bounds: DEFAULT_BOUNDS,
      storage: fakeStore,
    });
    expect(failedRes.savedDocumentId).toBeNull();
    expect(useDocumentsStore.getState().files).toHaveLength(0);
    expect(fakeStore.pdfs.size).toBe(0);

    // Metadata write failure deletes blob cleanly
    const origSetItem = (globalThis.window.localStorage as Storage).setItem;
    (globalThis.window.localStorage as Storage).setItem = () => {
      throw new Error('Quota exceeded');
    };
    const rollbackRes = await useDocumentsStore.getState().saveDocumentAndMaybePin({
      documentId: 'doc-rb',
      fileBlob: rawPdf,
      title: 'Rollback PDF',
      pageCount: 2,
      pages: [1],
      firstPageAspectHW: 1.4,
      bounds: DEFAULT_BOUNDS,
      storage: fakeStore,
    });
    expect(rollbackRes.savedDocumentId).toBeNull();
    expect(fakeStore.pdfs.size).toBe(0);
    (globalThis.window.localStorage as Storage).setItem = origSetItem;

    // Normal save preserves exact Blob byteSize & can reload intact
    const okRes = await useDocumentsStore.getState().saveDocumentAndMaybePin({
      documentId: 'doc-ok',
      fileBlob: rawPdf,
      title: 'Stored Evidence',
      pageCount: 3,
      pages: [1, 2],
      firstPageAspectHW: 1.4,
      bounds: DEFAULT_BOUNDS,
      storage: fakeStore,
    });
    expect(okRes.savedDocumentId).toBe('doc-ok');
    const storedBlob = await fakeStore.load('doc-ok');
    expect(storedBlob?.size).toBe(rawPdf.size);

    // Orphan cleanup: young (< 10 min) orphan kept, corrupt metadata skips cleanup, old (> 10 min) orphan deleted
    const now = Date.now();
    await fakeStore.save('young-orphan', rawPdf, now - 60_000);
    await fakeStore.save('old-orphan', rawPdf, now - DOC_ORPHAN_GRACE_MS - 10_000);

    const skipped = await cleanupOrphanDocumentBlobs(
      fakeStore,
      useDocumentsStore.getState().files,
      false,
      now
    );
    expect(skipped).toEqual([]);
    expect(fakeStore.pdfs.has('old-orphan')).toBe(true);

    const deleted = await cleanupOrphanDocumentBlobs(
      fakeStore,
      useDocumentsStore.getState().files,
      true,
      now
    );
    expect(deleted).toEqual(['old-orphan']);
    expect(fakeStore.pdfs.has('young-orphan')).toBe(true);
    expect(fakeStore.pdfs.has('doc-ok')).toBe(true);
  });

  it('integrates documents with ropes: anchor stability across flips, cascade delete, no duplicate rope copy, and 3-store dangling rule', async () => {
    const stack: PinnedDocument = {
      id: 'st-rope',
      documentId: 'doc-1',
      pages: [1, 2, 3],
      firstPageAspect: 1.4,
      x: 1,
      y: 2,
      width: 3.4,
      rotation: 0.02,
      zIndex: 5,
      createdAt: 100,
    };
    const note: StickyNote = {
      id: 'n-rope',
      text: 'Link target',
      color: 'yellow',
      x: -3,
      y: 1,
      rotation: 0,
      zIndex: 1,
      createdAt: 10,
      ...NEW_NOTE_FORMAT,
      runs: [],
      blocks: [{ type: 'text', checked: false }],
    };
    useNotesStore.setState({ notes: [note], metadataParsedOk: true });
    usePhotosStore.setState({ photos: [], metadataParsedOk: true });
    useDocumentsStore.setState({
      files: [{ id: 'doc-1', title: 'Dossier PDF', pageCount: 3, byteSize: 1000, createdAt: 1 }],
      pinnedDocs: [stack],
      metadataParsedOk: true,
    });

    const anchorPage1 = computeDocumentPinAnchor(stack, 0, 'Dossier PDF');
    useDocumentFlipStore.getState().flipNext(stack.id, stack.pages.length);
    const anchorPage2 = computeDocumentPinAnchor(stack, 0, 'Dossier PDF');
    expect(anchorPage2.x).toBeCloseTo(anchorPage1.x, 6);
    expect(anchorPage2.y).toBeCloseTo(anchorPage1.y, 6);

    const ropeId = useRopesStore
      .getState()
      .createRope({ kind: 'note', id: note.id }, { kind: 'document', id: stack.id })!;
    expect(ropeId).toBeTruthy();

    // Duplicating stack must NOT copy its rope
    const dupId = useDocumentsStore
      .getState()
      .duplicatePinnedStack(stack.id, DEFAULT_BOUNDS)!;
    expect(dupId).toBeTruthy();
    expect(useRopesStore.getState().ropes).toHaveLength(1);

    // Deleting stack cascades and deletes attached rope
    useDocumentsStore.getState().deletePinnedStack(stack.id);
    expect(useRopesStore.getState().ropes).toHaveLength(0);

    // 3-store dangling cleanup: if documents store failed to parse, preserve ropes!
    installMockLocalStorage({
      [NOTES_STORAGE_KEY]: JSON.stringify([note]),
      [PHOTOS_STORAGE_KEY]: JSON.stringify([]),
      [ROPES_STORAGE_KEY]: JSON.stringify([
        {
          id: 'r-doc-missing',
          fromKind: 'note',
          fromId: note.id,
          toKind: 'document',
          toId: 'nonexistent-stack',
          color: 'red',
          thickness: 'medium',
          slack: 'slack',
          label: '',
          createdAt: 1,
        },
        {
          id: 'r-note-photo-missing',
          fromKind: 'note',
          fromId: note.id,
          toKind: 'photo',
          toId: 'missing-photo',
          color: 'red',
          thickness: 'medium',
          slack: 'slack',
          label: '',
          createdAt: 2,
        },
      ]),
    });
    useRopesStore.getState().hydrateRopes();
    expect(useRopesStore.getState().ropes).toHaveLength(2);

    // Blocked when documentsParsedOk is false
    expect(useRopesStore.getState().runStartupDanglingCleanup(true, true, false)).toBe(0);
    expect(useRopesStore.getState().ropes).toHaveLength(2);

    // Runs once all three stores succeeded
    expect(useRopesStore.getState().runStartupDanglingCleanup(true, true, true)).toBe(2);
    expect(useRopesStore.getState().ropes).toHaveLength(0);
  });

  describe('document selection toggle, double-click protection, drag & no-mutation rules', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('selects on first click immediately, deselects on second single click, preserves drag & double-click', () => {
      vi.useFakeTimers();
      const onDeselect = vi.fn();
      const onOpenViewer = vi.fn();
      const ctrl = createDocumentClickController({ onDeselect, onOpenViewer, delayMs: 420 });

      // 1) First click on unselected doc -> selects immediately with 0 pending deselect
      ctrl.handlePointerDown(false);
      expect(ctrl.handlePointerUp(0, 100, 100, 1000)).toBe('selected');
      expect(ctrl.hasPendingDeselect()).toBe(false);
      vi.advanceTimersByTime(500);
      expect(onDeselect).not.toHaveBeenCalled();

      // 2) Dragging an already-selected doc -> never deselects
      ctrl.handlePointerDown(true);
      expect(ctrl.handlePointerUp(14, 114, 100, 2000)).toBe('dragged');
      expect(ctrl.hasPendingDeselect()).toBe(false);
      vi.advanceTimersByTime(500);
      expect(onDeselect).not.toHaveBeenCalled();

      // 3) Double-click on already-selected doc within window -> cancels deselect & opens viewer once
      ctrl.handlePointerDown(true);
      expect(ctrl.handlePointerUp(1, 100, 100, 3000)).toBe('pending-deselect');
      expect(ctrl.hasPendingDeselect()).toBe(true);
      vi.advanceTimersByTime(280);
      ctrl.handlePointerDown(true);
      expect(ctrl.handlePointerUp(1, 100, 100, 3280)).toBe('opened-viewer');
      expect(ctrl.handleNativeDoubleClick(3285)).toBe(false); // deduplicated
      expect(onOpenViewer).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(500);
      expect(onDeselect).not.toHaveBeenCalled();

      // 4) Single click on already-selected doc (no 2nd click) -> deselects cleanly after window
      vi.advanceTimersByTime(600);
      ctrl.handlePointerDown(true);
      expect(ctrl.handlePointerUp(2, 100, 100, 4500)).toBe('pending-deselect');
      vi.advanceTimersByTime(420);
      expect(onDeselect).toHaveBeenCalledTimes(1);

      ctrl.dispose();
    });

    it('clearDocumentSelection never modifies document data, positions, or DOC dialog state', () => {
      const stack: PinnedDocument = {
        id: 'st-toggle-1',
        documentId: 'doc-1',
        pages: [1, 2],
        firstPageAspect: 1.4,
        x: 2.25,
        y: -1.5,
        width: 3.4,
        rotation: 0.01,
        zIndex: 4,
        createdAt: 100,
      };
      useDocumentsStore.setState({
        pinnedDocs: [stack],
        selectedDocumentId: stack.id,
        isDocumentsDialogOpen: false,
        pickerSession: null,
      });

      const snapshotBefore = JSON.parse(JSON.stringify(useDocumentsStore.getState().pinnedDocs));
      useDocumentsStore.getState().clearDocumentSelection();

      const after = useDocumentsStore.getState();
      expect(after.selectedDocumentId).toBeNull();
      expect(after.pinnedDocs).toEqual(snapshotBefore);
      expect(after.isDocumentsDialogOpen).toBe(false);
      expect(after.pickerSession).toBeNull();
    });
  });
});
