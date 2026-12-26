import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import confirmDeleteDialogSource from '../components/ui/ConfirmDeleteDialog.tsx?raw';
import documentOverlaysSource from '../components/ui/DocumentOverlays.tsx?raw';
import photoOverlaysSource from '../components/ui/PhotoOverlays.tsx?raw';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { usePhotosStore } from '../store/usePhotosStore';
import type { DocumentBlobStore } from './documentStorage';
import type { ImageBlobStore } from './imageStorage';

function createMemoryDocStorage(): DocumentBlobStore {
  const blobs = new Map<string, Blob>();
  const thumbs = new Map<string, Blob>();
  return {
    isAvailable: () => true,
    save: vi.fn(async (id: string, blob: Blob) => {
      blobs.set(id, blob);
    }),
    load: vi.fn(async (id: string) => blobs.get(id) ?? null),
    delete: vi.fn(async (id: string) => {
      blobs.delete(id);
    }),
    listIds: vi.fn(async () => Array.from(blobs.keys())),
    listRecords: vi.fn(async () => []),
    saveThumb: vi.fn(async (id: string, blob: Blob) => {
      thumbs.set(id, blob);
    }),
    loadThumb: vi.fn(async (id: string) => thumbs.get(id) ?? null),
    deleteThumb: vi.fn(async (id: string) => {
      thumbs.delete(id);
    }),
    listThumbRecords: vi.fn(async () => []),
  };
}

function createMemoryImageStorage(): ImageBlobStore {
  const blobs = new Map<string, Blob>();
  return {
    isAvailable: () => true,
    save: vi.fn(async (id: string, blob: Blob) => {
      blobs.set(id, blob);
    }),
    load: vi.fn(async (id: string) => blobs.get(id) ?? null),
    delete: vi.fn(async (id: string) => {
      blobs.delete(id);
    }),
    listIds: vi.fn(async () => Array.from(blobs.keys())),
    listRecords: vi.fn(async () => []),
  };
}

describe('Delete confirmation dialog semantics (store-level)', () => {
  beforeEach(() => {
    useDocumentsStore.setState({
      files: [
        { id: 'pdf-a', title: 'Case_Report_Alpha.pdf', pageCount: 5, byteSize: 2048, createdAt: 1 },
        { id: 'pdf-b', title: 'Witness_Statement.pdf', pageCount: 2, byteSize: 1024, createdAt: 2 },
      ],
      pinnedDocs: [
        {
          id: 'stack-a1',
          documentId: 'pdf-a',
          pages: [1, 2],
          firstPageAspect: 1.4,
          x: 0,
          y: 0,
          width: 3,
          rotation: 0,
          zIndex: 1,
          createdAt: 1,
        },
        {
          id: 'stack-a2',
          documentId: 'pdf-a',
          pages: [3],
          firstPageAspect: 1.4,
          x: 4,
          y: 0,
          width: 3,
          rotation: 0,
          zIndex: 2,
          createdAt: 2,
        },
        {
          id: 'stack-b1',
          documentId: 'pdf-b',
          pages: [1],
          firstPageAspect: 1.4,
          x: -4,
          y: 0,
          width: 3,
          rotation: 0,
          zIndex: 3,
          createdAt: 3,
        },
      ],
      selectedDocumentId: 'stack-a1',
      confirmDeleteStackId: null,
      confirmDeleteFileId: null,
    });

    usePhotosStore.setState({
      photos: [
        {
          id: 'photo-1',
          imageId: 'shared-img',
          caption: 'Dock gate',
          x: 0,
          y: 0,
          width: 3,
          aspect: 1,
          rotation: 0,
          zIndex: 4,
          createdAt: 4,
        },
        {
          id: 'photo-2',
          imageId: 'shared-img',
          caption: 'Dock gate copy',
          x: 3,
          y: 0,
          width: 3,
          aspect: 1,
          rotation: 0,
          zIndex: 5,
          createdAt: 5,
        },
      ],
      selectedPhotoId: 'photo-1',
      confirmDeletePhotoId: null,
    });
  });

  afterEach(() => {
    useDocumentsStore.setState({
      files: [],
      pinnedDocs: [],
      selectedDocumentId: null,
      confirmDeleteStackId: null,
      confirmDeleteFileId: null,
    });
    usePhotosStore.setState({
      photos: [],
      selectedPhotoId: null,
      confirmDeletePhotoId: null,
    });
  });

  it('keeps PDF and stack intact on cancel, and removes only target stack on confirm', () => {
    const store = useDocumentsStore.getState();

    // Cancel flow
    store.requestDeleteStackConfirm('stack-a1');
    expect(useDocumentsStore.getState().confirmDeleteStackId).toBe('stack-a1');
    store.requestDeleteStackConfirm(null);
    expect(useDocumentsStore.getState().pinnedDocs).toHaveLength(3);
    expect(useDocumentsStore.getState().files).toHaveLength(2);

    // Confirm flow: removes ONLY stack-a1; pdf-a and stack-a2 remain intact
    store.requestDeleteStackConfirm('stack-a1');
    store.deletePinnedStack('stack-a1');

    const after = useDocumentsStore.getState();
    expect(after.confirmDeleteStackId).toBeNull();
    expect(after.selectedDocumentId).toBeNull();
    expect(after.pinnedDocs.map((s) => s.id)).toEqual(['stack-a2', 'stack-b1']);
    expect(after.files.map((f) => f.id)).toEqual(['pdf-a', 'pdf-b']);
  });

  it('keeps PDF and stacks intact on cancel, and deletes PDF plus its stacks on confirm', async () => {
    const storage = createMemoryDocStorage();
    const store = useDocumentsStore.getState();

    // Cancel flow
    store.requestDeleteFileConfirm('pdf-a');
    expect(useDocumentsStore.getState().confirmDeleteFileId).toBe('pdf-a');
    store.requestDeleteFileConfirm(null);
    expect(useDocumentsStore.getState().files).toHaveLength(2);
    expect(useDocumentsStore.getState().pinnedDocs).toHaveLength(3);

    // Confirm flow: removes pdf-a + stack-a1 + stack-a2, preserves pdf-b + stack-b1
    store.requestDeleteFileConfirm('pdf-a');
    await store.deleteDocumentFile('pdf-a', storage);

    const after = useDocumentsStore.getState();
    expect(after.confirmDeleteFileId).toBeNull();
    expect(after.selectedDocumentId).toBeNull();
    expect(after.files.map((f) => f.id)).toEqual(['pdf-b']);
    expect(after.pinnedDocs.map((s) => s.id)).toEqual(['stack-b1']);
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith('pdf-a');
    expect(storage.deleteThumb).toHaveBeenCalledTimes(1);
    expect(storage.deleteThumb).toHaveBeenCalledWith('pdf-a');
  });

  it('preserves shared photo blob until last reference is deleted and supports cancel', async () => {
    const imageStore = createMemoryImageStorage();
    const store = usePhotosStore.getState();

    // Cancel flow
    store.requestDeleteConfirm('photo-1');
    expect(usePhotosStore.getState().confirmDeletePhotoId).toBe('photo-1');
    store.requestDeleteConfirm(null);
    expect(usePhotosStore.getState().photos).toHaveLength(2);

    // Delete first copy: blob kept because photo-2 still references shared-img
    store.requestDeleteConfirm('photo-1');
    await store.deletePhoto('photo-1', imageStore);
    expect(usePhotosStore.getState().photos.map((p) => p.id)).toEqual(['photo-2']);
    expect(usePhotosStore.getState().confirmDeletePhotoId).toBeNull();
    expect(imageStore.delete).not.toHaveBeenCalled();

    // Delete last copy: blob now removed cleanly
    await store.deletePhoto('photo-2', imageStore);
    expect(usePhotosStore.getState().photos).toHaveLength(0);
    expect(imageStore.delete).toHaveBeenCalledTimes(1);
    expect(imageStore.delete).toHaveBeenCalledWith('shared-img');
  });
});

describe('ConfirmDeleteDialog visual, safety, accessibility & responsive contracts', () => {
  it('enforces alertdialog semantics, safe focus, Tab trap, no global Enter handler, and single-flight confirm', () => {
    expect(confirmDeleteDialogSource).toContain('role="alertdialog"');
    expect(confirmDeleteDialogSource).toContain('aria-modal="true"');
    expect(confirmDeleteDialogSource).toContain('aria-labelledby={headingId}');
    expect(confirmDeleteDialogSource).toContain('aria-describedby={describedBy}');
    expect(confirmDeleteDialogSource).toContain('aria-busy={isSubmitting}');
    expect(confirmDeleteDialogSource).toContain('cancelBtnRef.current?.focus()');
    expect(confirmDeleteDialogSource).toContain('restorePreviousFocus');
    expect(confirmDeleteDialogSource).toContain("e.key === 'Tab'");
    expect(confirmDeleteDialogSource).toContain("e.key === 'Escape'");
    expect(confirmDeleteDialogSource).not.toContain("e.key === 'Enter'");
    expect(confirmDeleteDialogSource).toContain('confirmLockedRef');
    expect(confirmDeleteDialogSource).toContain('disabled={isSubmitting}');
    expect(confirmDeleteDialogSource).toContain('isPromiseLike');
    expect(confirmDeleteDialogSource).not.toMatch(
      /if \(e\.target === e\.currentTarget\)[\s\S]*onConfirm/
    );
  });

  it('maintains BeBoard manila aesthetic and responsive wrap safety across 375px–1920px', () => {
    expect(confirmDeleteDialogSource).toContain('hud-paper-sheet');
    expect(confirmDeleteDialogSource).toContain('hud-paper-stitch');
    expect(confirmDeleteDialogSource).toContain('hud-brass-rivet');
    expect(confirmDeleteDialogSource).toContain('hud-key');
    expect(confirmDeleteDialogSource).toContain('w-[min(26.5rem,calc(100vw-24px))]');
    expect(confirmDeleteDialogSource).toContain('max-h-[calc(100dvh-24px)]');
    expect(confirmDeleteDialogSource).toContain('overflow-y-auto');
    expect(confirmDeleteDialogSource).toContain('overflow-x-hidden');
    expect(confirmDeleteDialogSource).toContain('[overflow-wrap:anywhere]');
    expect(confirmDeleteDialogSource).toContain('min-h-[44px]');
    expect(confirmDeleteDialogSource).toContain('flex-col-reverse');
  });

  it('distinguishes recoverable stack removal from permanent PDF/photo deletion and returns async promises', () => {
    // DocumentOverlays: stack uses trash icon and NO permanent warning; PDF file uses warning icon + permanent warning
    expect(documentOverlaysSource).toContain("iconVariant={stack ? 'trash' : 'warning'}");
    expect(documentOverlaysSource).toContain('Permanent action — this PDF cannot be recovered after deletion.');
    expect(documentOverlaysSource).toContain('return deleteDocumentFile(file.id)');
    expect(documentOverlaysSource).toContain('Remove Stack');
    expect(documentOverlaysSource).toContain('Delete PDF');
    expect(documentOverlaysSource).toContain('zIndexClass="z-[60]"');

    // PhotoOverlays: permanent warning + returns promise for pending lock
    expect(photoOverlaysSource).toContain('iconVariant="warning"');
    expect(photoOverlaysSource).toContain('You can undo this removal with Ctrl+Z or the Undo toast.');
    expect(photoOverlaysSource).toContain("deleteBoardSelection([{ kind: 'photo', id: photo.id }])");
    expect(photoOverlaysSource).toContain('Remove Photo');
    expect(photoOverlaysSource).toContain('zIndexClass="z-50"');
  });
});
