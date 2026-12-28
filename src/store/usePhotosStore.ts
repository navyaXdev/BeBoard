import { create } from 'zustand';
import type { BoardBounds } from '../types/board';
import {
  MAX_PHOTOS,
  MAX_PHOTO_CAPTION_CHARS,
  PHOTOS_STORAGE_KEY,
  PHOTO_MIN_WIDTH,
  type PinnedPhoto,
  getDefaultPhotoWidthForAspect,
} from '../types/photo';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  type ImageBlobStore,
  canDeleteImageBlob,
  checkStorageHeadroom,
  cleanupOrphanImages,
  defaultImageStorage,
  requestPersistentStorageOnce,
} from '../utils/imageStorage';
import {
  clampPhotoCaption,
  clampPhotoResizeToBoard,
  clampPhotoToBoard,
  findPhotoSpawnPosition,
} from '../utils/photoBounds';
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

export interface ParsedPhotosResult {
  photos: PinnedPhoto[];
  parsedOk: boolean;
}

export function loadPhotosFromStorage(): ParsedPhotosResult {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { photos: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(PHOTOS_STORAGE_KEY);
    if (raw === null) {
      // Missing key cleanly means zero saved photos (safe for orphan cleanup)
      return { photos: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { photos: [], parsedOk: false };
    }

    const valid: PinnedPhoto[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        item.id.length > 0 &&
        typeof item.imageId === 'string' &&
        item.imageId.length > 0 &&
        typeof item.x === 'number' &&
        Number.isFinite(item.x) &&
        typeof item.y === 'number' &&
        Number.isFinite(item.y) &&
        typeof item.width === 'number' &&
        Number.isFinite(item.width) &&
        item.width >= PHOTO_MIN_WIDTH &&
        typeof item.aspect === 'number' &&
        Number.isFinite(item.aspect) &&
        item.aspect > 0 &&
        typeof item.rotation === 'number' &&
        Number.isFinite(item.rotation) &&
        typeof item.zIndex === 'number' &&
        Number.isFinite(item.zIndex) &&
        typeof item.createdAt === 'number' &&
        Number.isFinite(item.createdAt)
      ) {
        valid.push({
          id: item.id,
          imageId: item.imageId,
          caption: typeof item.caption === 'string' ? clampPhotoCaption(item.caption) : '',
          x: item.x,
          y: item.y,
          width: item.width,
          aspect: item.aspect,
          rotation: item.rotation,
          zIndex: item.zIndex,
          createdAt: item.createdAt,
        });
      }
    }

    syncZOrderWatermark(valid);
    return { photos: valid.slice(0, MAX_PHOTOS), parsedOk: true };
  } catch {
    return { photos: [], parsedOk: false };
  }
}

export function savePhotosToStorage(photos: ReadonlyArray<PinnedPhoto>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(PHOTOS_STORAGE_KEY, JSON.stringify(photos));
  } catch {
    return false;
  }
}

function createPhotoUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function randomTiltRad(): number {
  const deg = Math.random() * 6 - 3; // -3deg .. +3deg
  return (deg * Math.PI) / 180;
}

export interface AddPhotoPayload {
  blob: Blob;
  aspect: number;
}

interface PhotosStoreState {
  photos: PinnedPhoto[];
  metadataParsedOk: boolean;
  selectedPhotoId: string | null;
  focusedPhotoId: string | null;
  draggingPhotoId: string | null;
  resizingPhotoId: string | null;
  editingCaptionPhotoId: string | null;
  confirmDeletePhotoId: string | null;
  isUploading: boolean;
  uploadProgress: string | null;
  statusMessage: string | null;
  indexedDbUnavailable: boolean;
  missingImageIds: Record<string, true>;

  setUploading: (uploading: boolean, progress?: string | null) => void;
  setStatusMessage: (msg: string | null) => void;
  setIndexedDbUnavailable: (flag: boolean) => void;
  markImageMissing: (imageId: string, missing: boolean) => void;
  clearPhotoSelection: () => void;

  addProcessedPhoto: (
    payload: AddPhotoPayload,
    targetX: number,
    targetY: number,
    bounds: BoardBounds,
    occupiedPositions?: ReadonlyArray<{ x: number; y: number }>,
    imageStore?: ImageBlobStore
  ) => Promise<string | null>;

  selectPhoto: (id: string | null) => void;
  focusPhotoByDelta: (delta: 1 | -1) => string | null;
  nudgeSelectedPhoto: (dx: number, dy: number, bounds: BoardBounds) => void;
  startPhotoDrag: (id: string) => void;
  movePhotoTo: (id: string, x: number, y: number, bounds: BoardBounds) => void;
  endPhotoDrag: () => void;

  startPhotoResize: (id: string) => void;
  resizePhotoTo: (id: string, desiredWidth: number, bounds: BoardBounds) => void;
  endPhotoResize: () => void;

  startCaptionEditing: (id: string) => void;
  finishCaptionEditing: (id: string, nextCaption?: string) => void;
  cancelCaptionEditing: () => void;

  requestDeleteConfirm: (id: string | null) => void;
  duplicatePhoto: (id: string, bounds: BoardBounds, occupiedPositions?: ReadonlyArray<{ x: number; y: number }>) => string | null;
  deletePhoto: (id: string, imageStore?: ImageBlobStore) => Promise<void>;

  renormalizeZIndices: (map: Map<string, number>) => boolean;
  applyPhotosBatch: (
    photos: ReadonlyArray<PinnedPhoto>,
    options?: { persist?: boolean }
  ) => boolean;
  hydratePhotos: () => void;
  runStartupOrphanCleanup: (imageStore?: ImageBlobStore) => Promise<string[]>;
}

const initialLoad = loadPhotosFromStorage();

export const usePhotosStore = create<PhotosStoreState>((set, get) => ({
  photos: initialLoad.photos,
  metadataParsedOk: initialLoad.parsedOk,
  selectedPhotoId: null,
  focusedPhotoId: null,
  draggingPhotoId: null,
  resizingPhotoId: null,
  editingCaptionPhotoId: null,
  confirmDeletePhotoId: null,
  isUploading: false,
  uploadProgress: null,
  statusMessage: null,
  indexedDbUnavailable: false,
  missingImageIds: {},

  setUploading: (uploading, progress = null) =>
    set({ isUploading: uploading, uploadProgress: progress }),

  setStatusMessage: (msg) => set({ statusMessage: msg }),

  setIndexedDbUnavailable: (flag) => set({ indexedDbUnavailable: flag }),

  markImageMissing: (imageId, missing) =>
    set((s) => {
      if (Boolean(s.missingImageIds[imageId]) === missing) return s;
      const next = { ...s.missingImageIds };
      if (missing) next[imageId] = true;
      else delete next[imageId];
      return { missingImageIds: next };
    }),

  clearPhotoSelection: () =>
    set({
      selectedPhotoId: null,
      focusedPhotoId: null,
      editingCaptionPhotoId: null,
      confirmDeletePhotoId: null,
    }),

  addProcessedPhoto: async (
    payload,
    targetX,
    targetY,
    bounds,
    occupiedPositions = [],
    imageStore = defaultImageStorage
  ) => {
    const { photos, indexedDbUnavailable } = get();
    if (photos.length >= MAX_PHOTOS) {
      set({ statusMessage: `Board limit reached (${MAX_PHOTOS} photos maximum).` });
      return null;
    }

    if (!imageStore.isAvailable() || indexedDbUnavailable) {
      if (!indexedDbUnavailable) {
        set({
          indexedDbUnavailable: true,
          statusMessage: 'Could not save the photo (IndexedDB unavailable).',
        });
      }
      return null;
    }

    const headroom = await checkStorageHeadroom();
    if (headroom.lowSpace) {
      set({ statusMessage: 'Storage is running low (< 50 MB free).' });
    }

    const imageId = `img-${createPhotoUid()}`;
    const createdAt = Date.now();

    // 1. Write image blob first
    try {
      await imageStore.save(imageId, payload.blob, createdAt);
    } catch {
      set({ statusMessage: 'Could not save the photo' });
      return null;
    }

    // 2. Write metadata second; roll back blob cleanly if metadata persistence fails
    const latestPhotos = get().photos;
    if (latestPhotos.length >= MAX_PHOTOS) {
      await imageStore.delete(imageId).catch(() => {});
      set({ statusMessage: `Board limit reached (${MAX_PHOTOS} photos maximum).` });
      return null;
    }

    const rotation = randomTiltRad();
    const width = getDefaultPhotoWidthForAspect(payload.aspect);
    const allOccupied = [
      ...occupiedPositions,
      ...latestPhotos.map((p) => ({ x: p.x, y: p.y })),
    ];
    const pos = findPhotoSpawnPosition(
      targetX,
      targetY,
      width,
      payload.aspect,
      rotation,
      bounds,
      allOccupied
    );

    const id = createPhotoUid();
    const newPhoto: PinnedPhoto = {
      id,
      imageId,
      caption: '',
      x: pos.x,
      y: pos.y,
      width,
      aspect: payload.aspect,
      rotation,
      zIndex: allocateTopLayerZ(latestPhotos),
      createdAt,
    };

    const nextPhotos = [...latestPhotos, newPhoto];
    const savedMeta = savePhotosToStorage(nextPhotos);
    if (!savedMeta) {
      await imageStore.delete(imageId).catch(() => {});
      set({ statusMessage: 'Could not save the photo' });
      return null;
    }

    void requestPersistentStorageOnce();

    set({
      photos: nextPhotos,
      metadataParsedOk: true,
      selectedPhotoId: id,
      focusedPhotoId: id,
      confirmDeletePhotoId: null,
    });
    return id;
  },

  selectPhoto: (id) => {
    if (!id) {
      set({ selectedPhotoId: null, confirmDeletePhotoId: null });
      return;
    }
    const { photos } = get();
    const target = photos.find((p) => p.id === id);
    if (!target) return;

    if (!RAISE_ON_INTERACT) {
      set({
        selectedPhotoId: id,
        focusedPhotoId: id,
        confirmDeletePhotoId: null,
      });
      return;
    }

    const topKnown = peekZOrderWatermark();
    const nextPhotos =
      target.zIndex >= topKnown
        ? photos
        : (() => {
            const z = allocateNextZIndex(photos);
            return photos.map((p) => (p.id === id ? { ...p, zIndex: z } : p));
          })();

    if (nextPhotos !== photos) {
      savePhotosToStorage(nextPhotos);
    }
    set({
      photos: nextPhotos,
      selectedPhotoId: id,
      focusedPhotoId: id,
      confirmDeletePhotoId: null,
    });
  },

  focusPhotoByDelta: (delta) => {
    const { photos, focusedPhotoId, selectedPhotoId } = get();
    if (photos.length === 0) return null;
    const ordered = [...photos].sort((a, b) => a.zIndex - b.zIndex);
    const curId = focusedPhotoId ?? selectedPhotoId;
    const curIdx = curId ? ordered.findIndex((p) => p.id === curId) : -1;
    const nextIdx =
      curIdx === -1
        ? delta > 0
          ? 0
          : ordered.length - 1
        : (curIdx + delta + ordered.length) % ordered.length;
    const next = ordered[nextIdx];
    get().selectPhoto(next.id);
    return next.id;
  },

  nudgeSelectedPhoto: (dx, dy, bounds) => {
    const { selectedPhotoId, photos } = get();
    if (!selectedPhotoId) return;
    const target = photos.find((p) => p.id === selectedPhotoId);
    if (!target) return;
    const clamped = clampPhotoToBoard(
      target.x + dx,
      target.y + dy,
      target.width,
      target.aspect,
      target.rotation,
      bounds
    );
    const nextPhotos = photos.map((p) =>
      p.id === selectedPhotoId ? { ...p, x: clamped.x, y: clamped.y } : p
    );
    savePhotosToStorage(nextPhotos);
    set({ photos: nextPhotos });
    emitConnectorObjectChanged('photo', selectedPhotoId);
  },

  startPhotoDrag: (id) => {
    const { photos } = get();
    const target = photos.find((p) => p.id === id);
    if (!target) return;

    if (!RAISE_ON_INTERACT) {
      set({
        selectedPhotoId: id,
        focusedPhotoId: id,
        draggingPhotoId: id,
        confirmDeletePhotoId: null,
      });
      return;
    }

    const topKnown = peekZOrderWatermark();
    const nextPhotos =
      target.zIndex >= topKnown
        ? photos
        : (() => {
            const z = allocateNextZIndex(photos);
            return photos.map((p) => (p.id === id ? { ...p, zIndex: z } : p));
          })();

    set({
      photos: nextPhotos,
      selectedPhotoId: id,
      focusedPhotoId: id,
      draggingPhotoId: id,
      confirmDeletePhotoId: null,
    });
  },

  movePhotoTo: (id, x, y, bounds) => {
    const target = get().photos.find((p) => p.id === id);
    if (!target) return;
    const clamped = clampPhotoToBoard(
      x,
      y,
      target.width,
      target.aspect,
      target.rotation,
      bounds
    );
    set((s) => ({
      photos: s.photos.map((p) =>
        p.id === id ? { ...p, x: clamped.x, y: clamped.y } : p
      ),
    }));
    emitConnectorObjectChanged('photo', id);
  },

  endPhotoDrag: () => {
    const { draggingPhotoId, photos } = get();
    if (!draggingPhotoId) return;
    savePhotosToStorage(photos);
    set({ draggingPhotoId: null });
  },

  startPhotoResize: (id) => {
    const { photos } = get();
    const target = photos.find((p) => p.id === id);
    if (!target) return;
    set({
      selectedPhotoId: id,
      focusedPhotoId: id,
      resizingPhotoId: id,
      confirmDeletePhotoId: null,
    });
  },

  resizePhotoTo: (id, desiredWidth, bounds) => {
    const target = get().photos.find((p) => p.id === id);
    if (!target) return;
    const res = clampPhotoResizeToBoard(
      target.x,
      target.y,
      desiredWidth,
      target.aspect,
      target.rotation,
      bounds
    );
    set((s) => ({
      photos: s.photos.map((p) =>
        p.id === id ? { ...p, width: res.width, x: res.x, y: res.y } : p
      ),
    }));
    emitConnectorObjectChanged('photo', id);
  },

  endPhotoResize: () => {
    const { resizingPhotoId, photos } = get();
    if (!resizingPhotoId) return;
    savePhotosToStorage(photos);
    set({ resizingPhotoId: null });
  },

  startCaptionEditing: (id) => {
    const target = get().photos.find((p) => p.id === id);
    if (!target) return;
    set({
      selectedPhotoId: id,
      focusedPhotoId: id,
      editingCaptionPhotoId: id,
      confirmDeletePhotoId: null,
    });
  },

  finishCaptionEditing: (id, nextCaption) => {
    const { editingCaptionPhotoId, photos } = get();
    if (editingCaptionPhotoId !== id) return;
    if (nextCaption !== undefined) {
      const clamped = clampPhotoCaption(nextCaption).slice(0, MAX_PHOTO_CAPTION_CHARS);
      const nextPhotos = photos.map((p) =>
        p.id === id ? { ...p, caption: clamped } : p
      );
      savePhotosToStorage(nextPhotos);
      set({ photos: nextPhotos, editingCaptionPhotoId: null });
      return;
    }
    set({ editingCaptionPhotoId: null });
  },

  cancelCaptionEditing: () => {
    set({ editingCaptionPhotoId: null });
  },

  requestDeleteConfirm: (id) => {
    set({ confirmDeletePhotoId: id });
  },

  duplicatePhoto: (id, bounds, occupiedPositions = []) => {
    const { photos } = get();
    const orig = photos.find((p) => p.id === id);
    if (!orig) return null;

    if (photos.length >= MAX_PHOTOS) {
      set({ statusMessage: `Board limit reached (${MAX_PHOTOS} photos maximum).` });
      return null;
    }

    const allOccupied = [
      ...occupiedPositions,
      ...photos.map((p) => ({ x: p.x, y: p.y })),
    ];
    const pos = findPhotoSpawnPosition(
      orig.x + 0.65,
      orig.y - 0.65,
      orig.width,
      orig.aspect,
      orig.rotation,
      bounds,
      allOccupied
    );

    const copyId = createPhotoUid();
    const copy: PinnedPhoto = {
      ...orig,
      id: copyId,
      // Shares the same imageId (reference-counted)
      imageId: orig.imageId,
      x: pos.x,
      y: pos.y,
      rotation: randomTiltRad(),
      zIndex: allocateDuplicateLayerZ('photo', id, photos),
      createdAt: Date.now(),
    };

    const refreshedPhotos = get().photos;
    const nextPhotos = [...refreshedPhotos, copy];
    savePhotosToStorage(nextPhotos);
    set({
      photos: nextPhotos,
      selectedPhotoId: copyId,
      focusedPhotoId: copyId,
      confirmDeletePhotoId: null,
    });
    return copyId;
  },

  deletePhoto: async (id, imageStore = defaultImageStorage) => {
    const {
      photos,
      selectedPhotoId,
      focusedPhotoId,
      draggingPhotoId,
      resizingPhotoId,
      editingCaptionPhotoId,
      confirmDeletePhotoId,
    } = get();

    const target = photos.find((p) => p.id === id);
    if (!target) return;

    const remaining = photos.filter((p) => p.id !== id);
    savePhotosToStorage(remaining);
    set({
      photos: remaining,
      selectedPhotoId: selectedPhotoId === id ? null : selectedPhotoId,
      focusedPhotoId: focusedPhotoId === id ? null : focusedPhotoId,
      draggingPhotoId: draggingPhotoId === id ? null : draggingPhotoId,
      resizingPhotoId: resizingPhotoId === id ? null : resizingPhotoId,
      editingCaptionPhotoId: editingCaptionPhotoId === id ? null : editingCaptionPhotoId,
      confirmDeletePhotoId: confirmDeletePhotoId === id ? null : confirmDeletePhotoId,
    });
    notifyItemDeleted('photo', id);

    if (canDeleteImageBlob(remaining, target.imageId) && imageStore.isAvailable()) {
      await imageStore.delete(target.imageId).catch(() => {});
    }
  },

  renormalizeZIndices: (map) => {
    const { photos } = get();
    let changed = false;
    const nextPhotos = photos.map((p) => {
      const nextZ = map.get(p.id);
      if (nextZ !== undefined && nextZ !== p.zIndex) {
        changed = true;
        return { ...p, zIndex: nextZ };
      }
      return p;
    });
    if (changed) {
      const saved = savePhotosToStorage(nextPhotos);
      if (!saved) return false;
      set({ photos: nextPhotos });
    }
    return true;
  },

  applyPhotosBatch: (photos, options) => {
    const nextPhotos = photos.map((p) => ({ ...p }));
    if (options?.persist !== false) {
      if (!savePhotosToStorage(nextPhotos)) return false;
    }
    set({ photos: nextPhotos });
    return true;
  },

  hydratePhotos: () => {
    const loaded = loadPhotosFromStorage();
    set({
      photos: loaded.photos,
      metadataParsedOk: loaded.parsedOk,
      selectedPhotoId: null,
      focusedPhotoId: null,
      draggingPhotoId: null,
      resizingPhotoId: null,
      editingCaptionPhotoId: null,
      confirmDeletePhotoId: null,
      isUploading: false,
      uploadProgress: null,
      statusMessage: null,
      missingImageIds: {},
    });
  },

  runStartupOrphanCleanup: async (imageStore = defaultImageStorage) => {
    const { photos, metadataParsedOk } = get();
    const referenced = new Set(photos.map((p) => p.imageId));
    return cleanupOrphanImages(imageStore, referenced, metadataParsedOk);
  },
}));

registerLayerStoreAdapter({
  kind: 'photo',
  getItems: () => usePhotosStore.getState().photos,
  applyZMap: (map) => usePhotosStore.getState().renormalizeZIndices(map),
  getSelectedId: () => usePhotosStore.getState().selectedPhotoId,
  selectItem: (id) => usePhotosStore.getState().selectPhoto(id),
});
