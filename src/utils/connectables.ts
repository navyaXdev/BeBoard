import { useDocumentsStore } from '../store/useDocumentsStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import type { PinnedDocument } from '../types/document';
import { getNoteDimensions, type StickyNote } from '../types/note';
import { getPhotoDimensions, type PinnedPhoto } from '../types/photo';
import type { ConnectableKind, RopeEndpointRef } from '../types/rope';
import { getDocumentStackDimensions } from './documentBounds';
import {
  computeItemSurfaceTopZ,
  computeLayerRankState,
  layerSlot,
} from './layerOrder';
import {
  computeCombinedStackRanks,
  notifyItemDeleted,
  subscribeItemDeleted,
} from './zOrder';

/**
 * Physical offset above each item's paper surface where strings wrap around the push-pin shaft,
 * sitting directly underneath the pin head (head underside is ~0.0555 above paper).
 */
export const ROPE_PIN_ATTACH_Z_OFFSET = 0.055;

export interface ConnectableBoundsItem {
  kind: ConnectableKind;
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  itemZ: number;
  /** Real highest Z point on this item (accounting for note bottom-right corner curl, stack height, and pin) */
  surfaceTopZ: number;
}

export interface ConnectableAnchor {
  kind: ConnectableKind;
  id: string;
  x: number;
  y: number;
  z: number;
  itemZ: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  rotation: number;
  label: string;
}

export interface ConnectableAdapter<T = unknown> {
  kind: ConnectableKind;
  listItems: () => ReadonlyArray<T>;
  findItem: (id: string) => T | undefined;
  exists: (id: string) => boolean;
  getAnchor: (id: string, stackRank?: number) => ConnectableAnchor | null;
  getSurfaceItem: (id: string, stackRank?: number) => ConnectableBoundsItem | null;
}

function rotateLocalPoint(
  centerX: number,
  centerY: number,
  localX: number,
  localY: number,
  rotationRad: number
): { x: number; y: number } {
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  return {
    x: centerX + localX * cos - localY * sin,
    y: centerY + localX * sin + localY * cos,
  };
}

export function computeNotePinAnchor(
  note: StickyNote,
  stackRank = 0,
  totalCount = Math.max(1, stackRank + 1)
): ConnectableAnchor {
  const { width, height } = getNoteDimensions(note.noteSize);
  const pinLocalY = height / 2 - 0.17;
  const world = rotateLocalPoint(note.x, note.y, 0, pinLocalY, note.rotation);
  const itemZ = layerSlot(stackRank, 'note', totalCount).z;
  return {
    kind: 'note',
    id: note.id,
    x: world.x,
    y: world.y,
    z: itemZ + ROPE_PIN_ATTACH_Z_OFFSET,
    itemZ,
    width,
    height,
    centerX: note.x,
    centerY: note.y,
    rotation: note.rotation,
    label: note.text.trim().slice(0, 24) || 'Sticky note',
  };
}

export function computePhotoPinAnchor(
  photo: PinnedPhoto,
  stackRank = 0,
  totalCount = Math.max(1, stackRank + 1)
): ConnectableAnchor {
  const dims = getPhotoDimensions(photo.width, photo.aspect);
  const pinLocalY = dims.height / 2 - 0.14;
  const world = rotateLocalPoint(photo.x, photo.y, 0, pinLocalY, photo.rotation);
  const itemZ = layerSlot(stackRank, 'photo', totalCount).z;
  return {
    kind: 'photo',
    id: photo.id,
    x: world.x,
    y: world.y,
    z: itemZ + ROPE_PIN_ATTACH_Z_OFFSET,
    itemZ,
    width: dims.width,
    height: dims.height,
    centerX: photo.x,
    centerY: photo.y,
    rotation: photo.rotation,
    label: photo.caption.trim().slice(0, 24) || 'Pinned photo',
  };
}

/**
 * Push-pin anchor at the top center of a pinned document stack (independent of current flipped page).
 */
export function computeDocumentPinAnchor(
  doc: PinnedDocument,
  stackRank = 0,
  title = 'Document',
  totalCount = Math.max(1, stackRank + 1)
): ConnectableAnchor {
  const dims = getDocumentStackDimensions(doc.width, doc.firstPageAspect);
  const pinLocalY = dims.height / 2 - 0.16;
  const world = rotateLocalPoint(doc.x, doc.y, 0, pinLocalY, doc.rotation);
  const itemZ = layerSlot(stackRank, 'document', totalCount).z;
  return {
    kind: 'document',
    id: doc.id,
    x: world.x,
    y: world.y,
    z: itemZ + ROPE_PIN_ATTACH_Z_OFFSET,
    itemZ,
    width: dims.width,
    height: dims.height,
    centerX: doc.x,
    centerY: doc.y,
    rotation: doc.rotation,
    label: title.slice(0, 24),
  };
}

function getNoteSurfaceItem(
  note: StickyNote,
  stackRank = 0,
  totalCount = Math.max(1, stackRank + 1)
): ConnectableBoundsItem {
  const { width, height } = getNoteDimensions(note.noteSize);
  const itemZ = layerSlot(stackRank, 'note', totalCount).z;
  return {
    kind: 'note',
    id: note.id,
    x: note.x,
    y: note.y,
    width,
    height,
    rotation: note.rotation,
    itemZ,
    surfaceTopZ: computeItemSurfaceTopZ(itemZ, 'note', width),
  };
}

function getPhotoSurfaceItem(
  photo: PinnedPhoto,
  stackRank = 0,
  totalCount = Math.max(1, stackRank + 1)
): ConnectableBoundsItem {
  const dims = getPhotoDimensions(photo.width, photo.aspect);
  const itemZ = layerSlot(stackRank, 'photo', totalCount).z;
  return {
    kind: 'photo',
    id: photo.id,
    x: photo.x,
    y: photo.y,
    width: dims.width,
    height: dims.height,
    rotation: photo.rotation,
    itemZ,
    surfaceTopZ: computeItemSurfaceTopZ(itemZ, 'photo', dims.width),
  };
}

function getDocumentSurfaceItem(
  doc: PinnedDocument,
  stackRank = 0,
  totalCount = Math.max(1, stackRank + 1)
): ConnectableBoundsItem {
  const dims = getDocumentStackDimensions(doc.width, doc.firstPageAspect);
  const itemZ = layerSlot(stackRank, 'document', totalCount).z;
  return {
    kind: 'document',
    id: doc.id,
    x: doc.x,
    y: doc.y,
    width: dims.width,
    height: dims.height,
    rotation: doc.rotation,
    itemZ,
    surfaceTopZ: computeItemSurfaceTopZ(itemZ, 'document', dims.width),
  };
}

/*
 * HOW TO ADD A NEW CONNECTABLE ITEM KIND (e.g., "card"):
 * 1. Add the new kind union member to `ConnectableKind` (and `isValidConnectableKind`) in `src/types/rope.ts`.
 * 2. Register a `ConnectableAdapter` entry below in `CONNECTABLE_REGISTRY` providing `listItems`,
 *    `findItem`, `exists`, `getAnchor` (its world push-pin position with rotation & size),
 *    and `getSurfaceItem` (its real sheet bounds and top Z).
 * 3. Call `notifyItemDeleted(newKind, id)` when that store deletes an item.
 * Ropes (`useRopesStore`, `RopesLayer`, `ConnectedRope`, `ropeGeometry`) require zero edits.
 */
export const CONNECTABLE_REGISTRY: Record<ConnectableKind, ConnectableAdapter<any>> = {
  note: {
    kind: 'note',
    listItems: () => useNotesStore.getState().notes,
    findItem: (id) => useNotesStore.getState().notes.find((n) => n.id === id),
    exists: (id) => useNotesStore.getState().notes.some((n) => n.id === id),
    getAnchor: (id, stackRank = 0) => {
      const note = useNotesStore.getState().notes.find((n) => n.id === id);
      return note ? computeNotePinAnchor(note, stackRank) : null;
    },
    getSurfaceItem: (id, stackRank = 0) => {
      const note = useNotesStore.getState().notes.find((n) => n.id === id);
      return note ? getNoteSurfaceItem(note, stackRank) : null;
    },
  },
  photo: {
    kind: 'photo',
    listItems: () => usePhotosStore.getState().photos,
    findItem: (id) => usePhotosStore.getState().photos.find((p) => p.id === id),
    exists: (id) => usePhotosStore.getState().photos.some((p) => p.id === id),
    getAnchor: (id, stackRank = 0) => {
      const photo = usePhotosStore.getState().photos.find((p) => p.id === id);
      return photo ? computePhotoPinAnchor(photo, stackRank) : null;
    },
    getSurfaceItem: (id, stackRank = 0) => {
      const photo = usePhotosStore.getState().photos.find((p) => p.id === id);
      return photo ? getPhotoSurfaceItem(photo, stackRank) : null;
    },
  },
  document: {
    kind: 'document',
    listItems: () => useDocumentsStore.getState().pinnedDocs,
    findItem: (id) => useDocumentsStore.getState().pinnedDocs.find((d) => d.id === id),
    exists: (id) => useDocumentsStore.getState().pinnedDocs.some((d) => d.id === id),
    getAnchor: (id, stackRank = 0) => {
      const state = useDocumentsStore.getState();
      const doc = state.pinnedDocs.find((d) => d.id === id);
      if (!doc) return null;
      const file = state.files.find((f) => f.id === doc.documentId);
      return computeDocumentPinAnchor(doc, stackRank, file?.title ?? 'Document');
    },
    getSurfaceItem: (id, stackRank = 0) => {
      const doc = useDocumentsStore.getState().pinnedDocs.find((d) => d.id === id);
      return doc ? getDocumentSurfaceItem(doc, stackRank) : null;
    },
  },
};

export function doesConnectableExist(kind: ConnectableKind, id: string): boolean {
  const adapter = CONNECTABLE_REGISTRY[kind];
  return adapter ? adapter.exists(id) : false;
}

export function getConnectableAnchor(
  kind: ConnectableKind,
  id: string,
  ranksMap?: Map<string, number>
): ConnectableAnchor | null {
  const adapter = CONNECTABLE_REGISTRY[kind];
  if (!adapter) return null;
  const rank =
    ranksMap?.get(id) ??
    computeCombinedStackRanks(
      useNotesStore.getState().notes,
      usePhotosStore.getState().photos,
      useDocumentsStore.getState().pinnedDocs
    ).ranks.get(id) ??
    0;
  return adapter.getAnchor(id, rank);
}

export interface ConnectableLiveSnapshot {
  anchorsByKey: Map<string, ConnectableAnchor>;
  surfaceItems: ConnectableBoundsItem[];
  ranks: Map<string, number>;
}

export function makeConnectableKey(kind: ConnectableKind, id: string): string {
  return `${kind}:${id}`;
}

export function buildLiveConnectableSnapshot(
  notesArg?: ReadonlyArray<StickyNote>,
  photosArg?: ReadonlyArray<PinnedPhoto>,
  docsArg?: ReadonlyArray<PinnedDocument>
): ConnectableLiveSnapshot {
  const notes = notesArg ?? useNotesStore.getState().notes;
  const photos = photosArg ?? usePhotosStore.getState().photos;
  const docsState = useDocumentsStore.getState();
  const docs = docsArg ?? docsState.pinnedDocs;
  const files = docsState.files;
  const textBoxes = useTextBoxesStore.getState().textBoxes;
  const shapes = useShapesStore.getState().shapes;
  const { ranksById, totalCount } = computeLayerRankState({
    notes,
    photos,
    docs,
    textBoxes,
    shapes,
  });

  const anchorsByKey = new Map<string, ConnectableAnchor>();
  const surfaceItems: ConnectableBoundsItem[] = [];

  for (const n of notes) {
    const rank = ranksById.get(n.id) ?? 0;
    anchorsByKey.set(
      makeConnectableKey('note', n.id),
      computeNotePinAnchor(n, rank, totalCount)
    );
    surfaceItems.push(getNoteSurfaceItem(n, rank, totalCount));
  }
  for (const p of photos) {
    const rank = ranksById.get(p.id) ?? 0;
    anchorsByKey.set(
      makeConnectableKey('photo', p.id),
      computePhotoPinAnchor(p, rank, totalCount)
    );
    surfaceItems.push(getPhotoSurfaceItem(p, rank, totalCount));
  }
  for (const d of docs) {
    const rank = ranksById.get(d.id) ?? 0;
    const file = files.find((f) => f.id === d.documentId);
    anchorsByKey.set(
      makeConnectableKey('document', d.id),
      computeDocumentPinAnchor(d, rank, file?.title ?? 'Document', totalCount)
    );
    surfaceItems.push(getDocumentSurfaceItem(d, rank, totalCount));
  }

  return { anchorsByKey, surfaceItems, ranks: ranksById };
}

export function isSameEndpoint(a: RopeEndpointRef, b: RopeEndpointRef): boolean {
  return a.kind === b.kind && a.id === b.id;
}

export type ConnectableDeletionListener = (kind: ConnectableKind, id: string) => void;

export function subscribeConnectableDeleted(
  listener: ConnectableDeletionListener
): () => void {
  return subscribeItemDeleted(listener);
}

export function notifyConnectableDeleted(
  kind: 'note' | 'photo' | 'document',
  id: string
): void {
  notifyItemDeleted(kind, id);
}
