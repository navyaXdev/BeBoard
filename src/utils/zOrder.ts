export interface ZOrderedItem {
  id: string;
  zIndex: number;
  createdAt: number;
}

export const Z_RENORMALIZE_THRESHOLD = 10_000;

let highestKnownZ = 0;

/**
 * Synchronizes the shared global zIndex watermark across loaded notes and photos.
 */
export function syncZOrderWatermark(items: ReadonlyArray<{ zIndex: number }>): void {
  for (const item of items) {
    if (Number.isFinite(item.zIndex) && item.zIndex > highestKnownZ) {
      highestKnownZ = item.zIndex;
    }
  }
}

export function resetZOrderWatermarkForTests(initial = 0): void {
  highestKnownZ = initial;
}

export function peekZOrderWatermark(): number {
  return highestKnownZ;
}

/**
 * Allocates the strictly next highest zIndex across notes and photos combined.
 */
export function allocateNextZIndex(localItems?: ReadonlyArray<{ zIndex: number }>): number {
  if (localItems) {
    syncZOrderWatermark(localItems);
  }
  highestKnownZ += 1;
  return highestKnownZ;
}

/**
 * Deterministic comparator for shared note + photo stacking: zIndex, then createdAt, then id.
 */
export function compareBoardItemsByZ(a: ZOrderedItem, b: ZOrderedItem): number {
  if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Computes combined 0-based global stack ranks for all board item kinds together
 * so items interleave smoothly without z-fighting.
 */
export function computeCombinedStackRanks(
  notes: ReadonlyArray<ZOrderedItem>,
  photos: ReadonlyArray<ZOrderedItem>,
  docs: ReadonlyArray<ZOrderedItem> = [],
  textBoxes: ReadonlyArray<ZOrderedItem> = [],
  annotations: ReadonlyArray<ZOrderedItem> = [],
  shapes: ReadonlyArray<ZOrderedItem> = []
): { ranks: Map<string, number>; totalCount: number } {
  const combined = [
    ...notes,
    ...photos,
    ...docs,
    ...textBoxes,
    ...annotations,
    ...shapes,
  ].sort(compareBoardItemsByZ);
  const ranks = new Map<string, number>();
  for (let i = 0; i < combined.length; i++) {
    ranks.set(combined[i].id, i);
  }
  return { ranks, totalCount: combined.length };
}

/**
 * Returns true if any item's zIndex exceeds the threshold and renormalizing to 1..N is needed.
 */
export function shouldRenormalizeZ(items: ReadonlyArray<{ zIndex: number }>): boolean {
  for (const it of items) {
    if (it.zIndex > Z_RENORMALIZE_THRESHOLD) return true;
  }
  return false;
}

/**
 * Computes 1..N normalized zIndex values for combined items sorted by (zIndex, createdAt, id).
 */
export function computeRenormalizedZMap(
  notes: ReadonlyArray<ZOrderedItem>,
  photos: ReadonlyArray<ZOrderedItem>,
  docs: ReadonlyArray<ZOrderedItem> = [],
  textBoxes: ReadonlyArray<ZOrderedItem> = [],
  annotations: ReadonlyArray<ZOrderedItem> = [],
  shapes: ReadonlyArray<ZOrderedItem> = [],
  arrows: ReadonlyArray<ZOrderedItem> = []
): Map<string, number> {
  const sorted = [
    ...notes,
    ...photos,
    ...docs,
    ...textBoxes,
    ...annotations,
    ...shapes,
    ...arrows,
  ].sort(compareBoardItemsByZ);
  const map = new Map<string, number>();
  for (let i = 0; i < sorted.length; i++) {
    map.set(sorted[i].id, i + 1);
  }
  highestKnownZ = sorted.length;
  return map;
}

import { emitConnectorObjectDeleted } from './connectorAnchors';

export type ItemDeletedListener = (kind: 'note' | 'photo' | 'document', id: string) => void;

const itemDeletedListeners = new Set<ItemDeletedListener>();

export function subscribeItemDeleted(listener: ItemDeletedListener): () => void {
  itemDeletedListeners.add(listener);
  return () => {
    itemDeletedListeners.delete(listener);
  };
}

export function notifyItemDeleted(kind: 'note' | 'photo' | 'document', id: string): void {
  for (const listener of Array.from(itemDeletedListeners)) {
    listener(kind, id);
  }
  emitConnectorObjectDeleted(kind, id);
}
