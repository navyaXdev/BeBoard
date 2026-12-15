import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { BOARD_FRONT_Z, getNoteDimensions, type StickyNote } from '../types/note';
import { getPhotoDimensions, type PinnedPhoto } from '../types/photo';
import type { ConnectableKind, RopeEndpointRef } from '../types/rope';
import { computeCombinedStackRanks, subscribeItemDeleted, notifyItemDeleted } from './zOrder';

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
  /** Real highest Z point on this item (accounting for note bottom-right corner curl and pin) */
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
  stackRank = 0
): ConnectableAnchor {
  const { width, height } = getNoteDimensions(note.noteSize);
  const pinLocalY = height / 2 - 0.17;
  const world = rotateLocalPoint(note.x, note.y, 0, pinLocalY, note.rotation);
  const itemZ = BOARD_FRONT_Z + 0.018 + stackRank * 0.0025;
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
  stackRank = 0
): ConnectableAnchor {
  const dims = getPhotoDimensions(photo.width, photo.aspect);
  const pinLocalY = dims.height / 2 - 0.14;
  const world = rotateLocalPoint(photo.x, photo.y, 0, pinLocalY, photo.rotation);
  const itemZ = BOARD_FRONT_Z + 0.018 + stackRank * 0.0025;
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

function getNoteSurfaceItem(note: StickyNote, stackRank = 0): ConnectableBoundsItem {
  const { width, height } = getNoteDimensions(note.noteSize);
  const itemZ = BOARD_FRONT_Z + 0.018 + stackRank * 0.0025;
  const maxCurl = 0.095 * (width / 2.4);
  return {
    kind: 'note',
    id: note.id,
    x: note.x,
    y: note.y,
    width,
    height,
    rotation: note.rotation,
    itemZ,
    surfaceTopZ: itemZ + Math.max(maxCurl, 0.015),
  };
}

function getPhotoSurfaceItem(photo: PinnedPhoto, stackRank = 0): ConnectableBoundsItem {
  const dims = getPhotoDimensions(photo.width, photo.aspect);
  const itemZ = BOARD_FRONT_Z + 0.018 + stackRank * 0.0025;
  return {
    kind: 'photo',
    id: photo.id,
    x: photo.x,
    y: photo.y,
    width: dims.width,
    height: dims.height,
    rotation: photo.rotation,
    itemZ,
    surfaceTopZ: itemZ + 0.018,
  };
}

/*
 * HOW TO ADD A NEW CONNECTABLE ITEM KIND (e.g., "card"):
 * 1. Add the new kind union member to `ConnectableKind` (and `isValidConnectableKind`) in `src/types/rope.ts`.
 * 2. Register a `ConnectableAdapter` entry below in `CONNECTABLE_REGISTRY` providing `listItems`,
 *    `findItem`, `exists`, `getAnchor` (its world push-pin tip/shaft position with rotation & size),
 *    and `getSurfaceItem` (its real sheet bounds and top Z).
 * 3. Call `notifyConnectableDeleted(newKind, id)` when that store deletes an item.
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
      usePhotosStore.getState().photos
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
  photosArg?: ReadonlyArray<PinnedPhoto>
): ConnectableLiveSnapshot {
  const notes = notesArg ?? useNotesStore.getState().notes;
  const photos = photosArg ?? usePhotosStore.getState().photos;
  const { ranks } = computeCombinedStackRanks(notes, photos);

  const anchorsByKey = new Map<string, ConnectableAnchor>();
  const surfaceItems: ConnectableBoundsItem[] = [];

  for (const n of notes) {
    const rank = ranks.get(n.id) ?? 0;
    anchorsByKey.set(makeConnectableKey('note', n.id), computeNotePinAnchor(n, rank));
    surfaceItems.push(getNoteSurfaceItem(n, rank));
  }
  for (const p of photos) {
    const rank = ranks.get(p.id) ?? 0;
    anchorsByKey.set(makeConnectableKey('photo', p.id), computePhotoPinAnchor(p, rank));
    surfaceItems.push(getPhotoSurfaceItem(p, rank));
  }

  return { anchorsByKey, surfaceItems, ranks };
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

export function notifyConnectableDeleted(kind: 'note' | 'photo', id: string): void {
  notifyItemDeleted(kind, id);
}
