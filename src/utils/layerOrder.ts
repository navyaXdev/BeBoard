import { BOARD_FRONT_Z } from '../types/note';
import {
  Z_RENORMALIZE_THRESHOLD,
  type ZOrderedItem,
  allocateNextZIndex,
  compareBoardItemsByZ,
  syncZOrderWatermark,
} from './zOrder';

export type LayerItemKind =
  | 'note'
  | 'photo'
  | 'document'
  | 'textbox'
  | 'shape'
  | 'arrow'
  | 'annotation';

export interface LayerItemRef {
  kind: LayerItemKind;
  id: string;
}

export interface LayerItemEntry extends LayerItemRef {
  zIndex: number;
  createdAt: number;
}

export interface LayerZPatch {
  ref: LayerItemRef;
  oldZ: number;
  newZ: number;
}

export type LayerOrderDirection = 'front' | 'back' | 'forward' | 'backward';

export type LayerOrderOperation =
  | LayerOrderDirection
  | { type: 'moveToIndex'; targetIndex: number };

/**
 * Controls whether clicking/dragging/editing an item bumps its zIndex to the top.
 * Must stay false so intentional stacking between shapes, text boxes, notes, photos, and PDFs is preserved.
 */
export const RAISE_ON_INTERACT = false;

import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from './workspaceStorage';

export const LAYER_MIGRATION_STORAGE_KEY = 'beboard.layerOrderMigrated.v1';

/**
 * Camera settings for depth-precision reference:
 * `near = 0.1`, `far = 350` (InvestigationBoard), `MAX_DISTANCE = 260` (CameraRig).
 * All layered board items share a bounded physical band [0.015 .. 0.301] (span 0.286u <= 0.30u),
 * preventing items from floating off the board on tilted presets or detaching drop shadows.
 */
export const LAYER_Z_MIN = BOARD_FRONT_Z + 0.014; // 0.015u
export const LAYER_Z_SPAN = 0.286; // max z = 0.301u (<= 0.30u above BOARD_FRONT_Z)
export const LAYER_DEFAULT_RANK_STEP = 0.004;

export const LAYER_ITEM_RENDER_ORDER_BASE = 10;
export const LAYER_SLOTS_PER_RANK = 8;
/** Sized comfortably above 100 notes + 60 photos + 30 docs + 150 text boxes + 600 annotations (940) */
export const LAYER_MAX_ITEM_CAPACITY = 1200;

export const ROPE_SHADOW_RENDER_ORDER = 5;
export const ROPE_PROXY_RENDER_ORDER = 9900;
export const ROPE_BASE_RENDER_ORDER = 10000;
export const ROPE_SLOTS_PER_ROPE = 4;
export const ROPE_PREVIEW_RENDER_ORDER = 10700;
export const ROPE_MODE_OUTLINE_RENDER_ORDER = 10710;
export const SELECTION_OVERLAY_RENDER_ORDER = 11000;

export interface LayerSlot {
  rank: number;
  z: number;
  baseRenderOrder: number;
  step: number;
  isFlat: boolean;
}

export function makeLayerKey(kind: LayerItemKind, id: string): string {
  return `${kind}:${id}`;
}

/**
 * Computes deterministic physical z (capped within LAYER_Z_MIN + LAYER_Z_SPAN <= 0.301u)
 * and monotonic renderOrder band for any item rank and kind.
 */
export function layerSlot(
  rank: number,
  kind: LayerItemKind,
  totalCount = 1
): LayerSlot {
  const safeTotal = Math.max(1, Math.floor(totalCount));
  const safeRank = Math.max(0, Math.min(safeTotal - 1, Math.floor(rank)));
  const step =
    safeTotal <= 1
      ? 0
      : Math.min(LAYER_DEFAULT_RANK_STEP, LAYER_Z_SPAN / (safeTotal - 1));
  const z = LAYER_Z_MIN + safeRank * step;
  const baseRenderOrder =
    LAYER_ITEM_RENDER_ORDER_BASE + safeRank * LAYER_SLOTS_PER_RANK;
  return {
    rank: safeRank,
    z,
    baseRenderOrder,
    step,
    isFlat:
      kind === 'textbox' ||
      kind === 'shape' ||
      kind === 'arrow' ||
      kind === 'annotation',
  };
}

/**
 * Computes the exact physical slot (`z` and `baseRenderOrder`) that a brand-new item
 * added via `allocateTopLayerZ()` will occupy once committed on top of `existingCount` items.
 * Used by live drawing/arrow previews so preview and finalized meshes share identical depth.
 */
export function computeNextTopLayerSlot(
  existingCount: number,
  kind: LayerItemKind
): LayerSlot {
  const safeExisting = Math.max(0, Math.floor(existingCount));
  return layerSlot(safeExisting, kind, safeExisting + 1);
}

/**
 * Returns the upper Z surface of an item at `itemZ` so ropes and crossed-item clearances
 * arch cleanly above curled notes, photos, document stacks, and flat text/shape items.
 */
export function computeItemSurfaceTopZ(
  itemZ: number,
  kind: LayerItemKind,
  width = 2.4
): number {
  switch (kind) {
    case 'note': {
      const maxCurl = 0.095 * (width / 2.4);
      return itemZ + Math.max(maxCurl, 0.015);
    }
    case 'photo':
      return itemZ + 0.018;
    case 'document':
      return itemZ + 0.036;
    case 'textbox':
      return itemZ + 0.004;
    case 'shape':
    case 'arrow':
    case 'annotation':
      return itemZ + 0.006;
  }
}

export interface CombinedLayerInputs {
  notes?: ReadonlyArray<ZOrderedItem>;
  photos?: ReadonlyArray<ZOrderedItem>;
  docs?: ReadonlyArray<ZOrderedItem>;
  textBoxes?: ReadonlyArray<ZOrderedItem>;
  shapes?: ReadonlyArray<ZOrderedItem>;
  arrows?: ReadonlyArray<ZOrderedItem>;
  annotations?: ReadonlyArray<ZOrderedItem>;
}

export function compareLayerItems(a: LayerItemEntry, b: LayerItemEntry): number {
  const base = compareBoardItemsByZ(a, b);
  if (base !== 0) return base;
  return a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0;
}

/**
 * Merges all active stores into a single canonical bottom-to-top stacking sequence
 * sorted deterministically by `(zIndex, createdAt, id)`.
 */
export function buildOrderedLayerList(
  inputs: CombinedLayerInputs
): LayerItemEntry[] {
  const merged: LayerItemEntry[] = [];

  if (inputs.notes) {
    for (const n of inputs.notes) {
      merged.push({ kind: 'note', id: n.id, zIndex: n.zIndex, createdAt: n.createdAt });
    }
  }
  if (inputs.photos) {
    for (const p of inputs.photos) {
      merged.push({ kind: 'photo', id: p.id, zIndex: p.zIndex, createdAt: p.createdAt });
    }
  }
  if (inputs.docs) {
    for (const d of inputs.docs) {
      merged.push({ kind: 'document', id: d.id, zIndex: d.zIndex, createdAt: d.createdAt });
    }
  }
  if (inputs.textBoxes) {
    for (const tb of inputs.textBoxes) {
      merged.push({
        kind: 'textbox',
        id: tb.id,
        zIndex: tb.zIndex,
        createdAt: tb.createdAt,
      });
    }
  }
  if (inputs.shapes) {
    for (const sh of inputs.shapes) {
      merged.push({
        kind: 'shape',
        id: sh.id,
        zIndex: sh.zIndex,
        createdAt: sh.createdAt,
      });
    }
  }
  if (inputs.arrows) {
    for (const ar of inputs.arrows) {
      merged.push({
        kind: 'arrow',
        id: ar.id,
        zIndex: ar.zIndex,
        createdAt: ar.createdAt,
      });
    }
  }
  if (inputs.annotations) {
    for (const a of inputs.annotations) {
      merged.push({
        kind: 'annotation',
        id: a.id,
        zIndex: a.zIndex,
        createdAt: a.createdAt,
      });
    }
  }

  merged.sort(compareLayerItems);
  return merged;
}

export function computeLayerRankState(inputs: CombinedLayerInputs): {
  ordered: LayerItemEntry[];
  ranksById: Map<string, number>;
  ranksByKey: Map<string, number>;
  totalCount: number;
} {
  const ordered = buildOrderedLayerList(inputs);
  const ranksById = new Map<string, number>();
  const ranksByKey = new Map<string, number>();
  for (let i = 0; i < ordered.length; i++) {
    ranksById.set(ordered[i].id, i);
    ranksByKey.set(makeLayerKey(ordered[i].kind, ordered[i].id), i);
  }
  return {
    ordered,
    ranksById,
    ranksByKey,
    totalCount: ordered.length,
  };
}

/**
 * Reorders `selectedKeys` cleanly inside the full combined list while preserving the relative order
 * of multi-selections, returning minimal `{ ref, oldZ, newZ }` patches (with automatic
 * renormalization to 1..N when integer gaps collapse or ties prevent strict zIndex monotonicity).
 */
export function computeLayerOrderMutation(
  ordered: ReadonlyArray<LayerItemEntry>,
  selectedRefs: ReadonlyArray<LayerItemRef>,
  op: LayerOrderOperation
): LayerZPatch[] {
  if (ordered.length <= 1 || selectedRefs.length === 0) return [];

  const selKeySet = new Set(selectedRefs.map((r) => makeLayerKey(r.kind, r.id)));
  const selectedCount = ordered.filter((it) =>
    selKeySet.has(makeLayerKey(it.kind, it.id))
  ).length;
  if (selectedCount === 0 || selectedCount === ordered.length) {
    return [];
  }

  const next = ordered.slice();
  const opType = typeof op === 'string' ? op : op.type;

  if (opType === 'front') {
    const rest = next.filter((it) => !selKeySet.has(makeLayerKey(it.kind, it.id)));
    const picked = next.filter((it) => selKeySet.has(makeLayerKey(it.kind, it.id)));
    next.splice(0, next.length, ...rest, ...picked);
  } else if (opType === 'back') {
    const rest = next.filter((it) => !selKeySet.has(makeLayerKey(it.kind, it.id)));
    const picked = next.filter((it) => selKeySet.has(makeLayerKey(it.kind, it.id)));
    next.splice(0, next.length, ...picked, ...rest);
  } else if (opType === 'forward') {
    for (let i = next.length - 2; i >= 0; i--) {
      const kCur = makeLayerKey(next[i].kind, next[i].id);
      const kNext = makeLayerKey(next[i + 1].kind, next[i + 1].id);
      if (selKeySet.has(kCur) && !selKeySet.has(kNext)) {
        const tmp = next[i];
        next[i] = next[i + 1];
        next[i + 1] = tmp;
      }
    }
  } else if (opType === 'backward') {
    for (let i = 1; i < next.length; i++) {
      const kCur = makeLayerKey(next[i].kind, next[i].id);
      const kPrev = makeLayerKey(next[i - 1].kind, next[i - 1].id);
      if (selKeySet.has(kCur) && !selKeySet.has(kPrev)) {
        const tmp = next[i];
        next[i] = next[i - 1];
        next[i - 1] = tmp;
      }
    }
  } else if (typeof op === 'object' && op.type === 'moveToIndex') {
    const rest = next.filter((it) => !selKeySet.has(makeLayerKey(it.kind, it.id)));
    const picked = next.filter((it) => selKeySet.has(makeLayerKey(it.kind, it.id)));
    const clampedTarget = Math.max(0, Math.min(rest.length, Math.round(op.targetIndex)));
    rest.splice(clampedTarget, 0, ...picked);
    next.splice(0, next.length, ...rest);
  }

  let orderChanged = false;
  for (let i = 0; i < next.length; i++) {
    if (
      next[i].id !== ordered[i].id ||
      next[i].kind !== ordered[i].kind
    ) {
      orderChanged = true;
      break;
    }
  }
  if (!orderChanged) return [];

  // Attempt minimal slot-reassignment first (1-for-1 z-slot reuse when existing slots are strictly increasing)
  const sortedZSlots = ordered.map((it) => it.zIndex).sort((a, b) => a - b);
  let hasStrictGaps = true;
  let maxAssigned = 0;
  for (let i = 0; i < sortedZSlots.length; i++) {
    if (!Number.isFinite(sortedZSlots[i])) {
      hasStrictGaps = false;
      break;
    }
    if (i > 0 && sortedZSlots[i] <= sortedZSlots[i - 1]) {
      hasStrictGaps = false;
      break;
    }
    if (sortedZSlots[i] > maxAssigned) maxAssigned = sortedZSlots[i];
  }

  const assignTargets = new Array<number>(next.length);
  if (hasStrictGaps && maxAssigned <= Z_RENORMALIZE_THRESHOLD) {
    for (let i = 0; i < next.length; i++) {
      assignTargets[i] = sortedZSlots[i];
    }
  } else {
    // Ties or > threshold: cleanly renormalize 1..N across the new ordering
    for (let i = 0; i < next.length; i++) {
      assignTargets[i] = i + 1;
    }
  }

  const patches: LayerZPatch[] = [];
  for (let i = 0; i < next.length; i++) {
    const entry = next[i];
    const targetZ = assignTargets[i];
    if (targetZ !== entry.zIndex) {
      patches.push({
        ref: { kind: entry.kind, id: entry.id },
        oldZ: entry.zIndex,
        newZ: targetZ,
      });
    }
  }

  if (assignTargets.length > 0) {
    syncZOrderWatermark(assignTargets.map((zIndex) => ({ zIndex })));
  }

  return patches;
}

/**
 * Computes the zIndex + optional neighbor shift patches to insert a duplicated item
 * directly above `originalRef` in the combined sequence.
 */
export function computeDuplicateInsertZ(
  ordered: ReadonlyArray<LayerItemEntry>,
  originalRef: LayerItemRef
): { duplicateZ: number; patches: LayerZPatch[] } {
  const idx = ordered.findIndex(
    (it) => it.kind === originalRef.kind && it.id === originalRef.id
  );
  if (idx === -1) {
    const topZ = ordered.length > 0 ? ordered[ordered.length - 1].zIndex : 0;
    const duplicateZ = topZ + 1;
    syncZOrderWatermark([{ zIndex: duplicateZ }]);
    return { duplicateZ, patches: [] };
  }

  if (idx === ordered.length - 1) {
    const duplicateZ = ordered[idx].zIndex + 1;
    syncZOrderWatermark([{ zIndex: duplicateZ }]);
    return { duplicateZ, patches: [] };
  }

  const origZ = ordered[idx].zIndex;
  const aboveZ = ordered[idx + 1].zIndex;
  if (aboveZ - origZ >= 2 && aboveZ <= Z_RENORMALIZE_THRESHOLD) {
    const duplicateZ = Math.floor((origZ + aboveZ) / 2);
    return { duplicateZ, patches: [] };
  }

  // Gap exhausted or tied: assign clean monotonic zIndex (1..N+1) keeping duplicate right at idx+1
  const patches: LayerZPatch[] = [];
  for (let i = 0; i <= idx; i++) {
    const targetZ = i + 1;
    if (ordered[i].zIndex !== targetZ) {
      patches.push({
        ref: { kind: ordered[i].kind, id: ordered[i].id },
        oldZ: ordered[i].zIndex,
        newZ: targetZ,
      });
    }
  }
  const duplicateZ = idx + 2;
  for (let i = idx + 1; i < ordered.length; i++) {
    const targetZ = i + 2;
    if (ordered[i].zIndex !== targetZ) {
      patches.push({
        ref: { kind: ordered[i].kind, id: ordered[i].id },
        oldZ: ordered[i].zIndex,
        newZ: targetZ,
      });
    }
  }
  syncZOrderWatermark([{ zIndex: ordered.length + 1 }]);
  return { duplicateZ, patches };
}

export interface LayerMigrationInputs {
  notes: ReadonlyArray<ZOrderedItem>;
  photos: ReadonlyArray<ZOrderedItem>;
  docs: ReadonlyArray<ZOrderedItem>;
  textBoxes: ReadonlyArray<ZOrderedItem>;
  shapes?: ReadonlyArray<ZOrderedItem>;
  arrows?: ReadonlyArray<ZOrderedItem>;
  annotations?: ReadonlyArray<ZOrderedItem>;
  allParsedOk: boolean;
  alreadyMigrated: boolean;
}

export interface LayerMigrationPlan {
  shouldRun: boolean;
  notePatches: Map<string, number>;
  photoPatches: Map<string, number>;
  docPatches: Map<string, number>;
  textBoxPatches: Map<string, number>;
  shapePatches: Map<string, number>;
  arrowPatches: Map<string, number>;
  annotationPatches: Map<string, number>;
  highestZ: number;
}

/**
 * Pure one-time idempotent startup migration planner:
 * - Never runs unless ALL loaded stores parsed cleanly (`allParsedOk === true`).
 * - Preserves existing visual stacking: legacy textBoxes/annotations remain strictly below
 *   existing pinned Notes/Photos/Documents while entering the single monotonic zIndex sequence.
 */
export function computeInitialLayerMigration(
  inputs: LayerMigrationInputs
): LayerMigrationPlan {
  const emptyPlan: LayerMigrationPlan = {
    shouldRun: false,
    notePatches: new Map(),
    photoPatches: new Map(),
    docPatches: new Map(),
    textBoxPatches: new Map(),
    shapePatches: new Map(),
    arrowPatches: new Map(),
    annotationPatches: new Map(),
    highestZ: 0,
  };

  if (inputs.alreadyMigrated || !inputs.allParsedOk) {
    return emptyPlan;
  }

  const lowerAnnotations = [...(inputs.annotations ?? [])].map((a) => ({
    ...a,
    kind: 'annotation' as const,
  }));
  const lowerArrows = [...(inputs.arrows ?? [])].map((ar) => ({
    ...ar,
    kind: 'arrow' as const,
  }));
  const lowerShapes = [...(inputs.shapes ?? [])].map((sh) => ({
    ...sh,
    kind: 'shape' as const,
  }));
  const lowerTextBoxes = [...inputs.textBoxes].map((tb) => ({
    ...tb,
    kind: 'textbox' as const,
  }));
  lowerAnnotations.sort(compareLayerItems);
  lowerArrows.sort(compareLayerItems);
  lowerShapes.sort(compareLayerItems);
  lowerTextBoxes.sort(compareLayerItems);

  const pinnedCombined = buildOrderedLayerList({
    notes: inputs.notes,
    photos: inputs.photos,
    docs: inputs.docs,
  });

  const orderedAll: LayerItemEntry[] = [
    ...lowerAnnotations,
    ...lowerArrows,
    ...lowerShapes,
    ...lowerTextBoxes,
    ...pinnedCombined,
  ];

  const notePatches = new Map<string, number>();
  const photoPatches = new Map<string, number>();
  const docPatches = new Map<string, number>();
  const textBoxPatches = new Map<string, number>();
  const shapePatches = new Map<string, number>();
  const arrowPatches = new Map<string, number>();
  const annotationPatches = new Map<string, number>();

  for (let i = 0; i < orderedAll.length; i++) {
    const entry = orderedAll[i];
    const targetZ = i + 1;
    if (entry.zIndex !== targetZ) {
      switch (entry.kind) {
        case 'note':
          notePatches.set(entry.id, targetZ);
          break;
        case 'photo':
          photoPatches.set(entry.id, targetZ);
          break;
        case 'document':
          docPatches.set(entry.id, targetZ);
          break;
        case 'textbox':
          textBoxPatches.set(entry.id, targetZ);
          break;
        case 'shape':
          shapePatches.set(entry.id, targetZ);
          break;
        case 'arrow':
          arrowPatches.set(entry.id, targetZ);
          break;
        case 'annotation':
          annotationPatches.set(entry.id, targetZ);
          break;
      }
    }
  }

  return {
    shouldRun: true,
    notePatches,
    photoPatches,
    docPatches,
    textBoxPatches,
    shapePatches,
    arrowPatches,
    annotationPatches,
    highestZ: orderedAll.length,
  };
}

export function readLayerMigrationFlag(storage?: Storage | null): boolean {
  try {
    if (storage !== undefined) {
      if (!storage) return false;
      return storage.getItem(LAYER_MIGRATION_STORAGE_KEY) === '1';
    }
    return readCaseStorageItem(LAYER_MIGRATION_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeLayerMigrationFlag(storage?: Storage | null): boolean {
  try {
    if (storage !== undefined) {
      if (!storage) return false;
      storage.setItem(LAYER_MIGRATION_STORAGE_KEY, '1');
      return true;
    }
    return writeCaseStorageItem(LAYER_MIGRATION_STORAGE_KEY, '1');
  } catch {
    return false;
  }
}

export function runInitialLayerMigration(params: {
  notes: ReadonlyArray<ZOrderedItem>;
  photos: ReadonlyArray<ZOrderedItem>;
  docs: ReadonlyArray<ZOrderedItem>;
  textBoxes: ReadonlyArray<ZOrderedItem>;
  shapes?: ReadonlyArray<ZOrderedItem>;
  arrows?: ReadonlyArray<ZOrderedItem>;
  annotations?: ReadonlyArray<ZOrderedItem>;
  allParsedOk: boolean;
  applyNoteZ: (map: Map<string, number>) => boolean;
  applyPhotoZ: (map: Map<string, number>) => boolean;
  applyDocZ: (map: Map<string, number>) => boolean;
  applyTextBoxZ: (map: Map<string, number>) => boolean;
  applyShapeZ?: (map: Map<string, number>) => boolean;
  applyArrowZ?: (map: Map<string, number>) => boolean;
  applyAnnotationZ?: (map: Map<string, number>) => boolean;
  storage?: Storage | null;
}): boolean {
  const alreadyMigrated = readLayerMigrationFlag(params.storage);
  const plan = computeInitialLayerMigration({
    notes: params.notes,
    photos: params.photos,
    docs: params.docs,
    textBoxes: params.textBoxes,
    shapes: params.shapes,
    arrows: params.arrows,
    annotations: params.annotations,
    allParsedOk: params.allParsedOk,
    alreadyMigrated,
  });

  if (!plan.shouldRun) return false;

  const notesOk =
    plan.notePatches.size === 0 || params.applyNoteZ(plan.notePatches);
  const photosOk =
    plan.photoPatches.size === 0 || params.applyPhotoZ(plan.photoPatches);
  const docsOk =
    plan.docPatches.size === 0 || params.applyDocZ(plan.docPatches);
  const tbOk =
    plan.textBoxPatches.size === 0 || params.applyTextBoxZ(plan.textBoxPatches);
  const shapeOk =
    plan.shapePatches.size === 0 ||
    (params.applyShapeZ ? params.applyShapeZ(plan.shapePatches) : true);
  const arrowOk =
    plan.arrowPatches.size === 0 ||
    (params.applyArrowZ ? params.applyArrowZ(plan.arrowPatches) : true);
  const annOk =
    plan.annotationPatches.size === 0 ||
    (params.applyAnnotationZ ? params.applyAnnotationZ(plan.annotationPatches) : true);

  if (!notesOk || !photosOk || !docsOk || !tbOk || !shapeOk || !arrowOk || !annOk) {
    return false;
  }

  if (plan.highestZ > 0) {
    syncZOrderWatermark([{ zIndex: plan.highestZ }]);
  }

  return writeLayerMigrationFlag(params.storage);
}

export interface LayerStoreAdapter {
  kind: LayerItemKind;
  getItems: () => ReadonlyArray<ZOrderedItem>;
  applyZMap: (map: Map<string, number>) => boolean;
  getSelectedId?: () => string | null;
  selectItem?: (id: string | null) => void;
  expandSelectionRefs?: (id: string) => ReadonlyArray<LayerItemRef>;
}

const registeredLayerAdapters = new Map<LayerItemKind, LayerStoreAdapter>();

export type LayerRenormEvent =
  | { kind: 'compact'; idMap: ReadonlyMap<string, number> }
  | { kind: 'duplicate-shift'; patches: ReadonlyArray<LayerZPatch> };

type LayerRenormListener = (event: LayerRenormEvent) => void;
const layerRenormListeners = new Set<LayerRenormListener>();

export function subscribeLayerRenormalization(
  listener: LayerRenormListener
): () => void {
  layerRenormListeners.add(listener);
  return () => {
    layerRenormListeners.delete(listener);
  };
}

export function notifyLayerRenormalized(event: LayerRenormEvent): void {
  for (const listener of layerRenormListeners) {
    listener(event);
  }
}

/**
 * Registers a store with the pure layer coordinator without introducing store-to-store circular imports.
 */
export function registerLayerStoreAdapter(adapter: LayerStoreAdapter): void {
  registeredLayerAdapters.set(adapter.kind, adapter);
}

const SELECTION_PRIORITY_KINDS: ReadonlyArray<LayerItemKind> = [
  'document',
  'photo',
  'note',
  'shape',
  'arrow',
  'textbox',
  'annotation',
];

export function expandSelectionGroupRefs(
  refs: ReadonlyArray<LayerItemRef>
): LayerItemRef[] {
  const expanded: LayerItemRef[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const adapter = registeredLayerAdapters.get(ref.kind);
    const items = adapter?.expandSelectionRefs?.(ref.id) ?? [ref];
    for (const item of items) {
      const k = makeLayerKey(item.kind, item.id);
      if (!seen.has(k)) {
        seen.add(k);
        expanded.push(item);
      }
    }
  }
  return expanded;
}

/**
 * Returns the single active selected board item across all registered layered stores.
 */
export function getPrimarySelectedLayerItem(): LayerItemRef | null {
  for (const kind of SELECTION_PRIORITY_KINDS) {
    const adapter = registeredLayerAdapters.get(kind);
    const id = adapter?.getSelectedId?.();
    if (id && adapter?.getItems().some((it) => it.id === id)) {
      return { kind, id };
    }
  }
  return null;
}

/**
 * Clears selection in every registered layer store except `exceptKind` (enforcing single-item selection).
 */
export function clearOtherLayerSelections(exceptKind?: LayerItemKind): void {
  for (const [kind, adapter] of registeredLayerAdapters.entries()) {
    if (kind !== exceptKind) {
      adapter.selectItem?.(null);
    }
  }
}

export function hasRegisteredLayerItem(ref: LayerItemRef): boolean {
  const adapter = registeredLayerAdapters.get(ref.kind);
  return adapter ? adapter.getItems().some((it) => it.id === ref.id) : false;
}

export function getRegisteredLayerInputs(): CombinedLayerInputs {
  const inputs: CombinedLayerInputs = {};
  const notes = registeredLayerAdapters.get('note');
  if (notes) inputs.notes = notes.getItems();
  const photos = registeredLayerAdapters.get('photo');
  if (photos) inputs.photos = photos.getItems();
  const docs = registeredLayerAdapters.get('document');
  if (docs) inputs.docs = docs.getItems();
  const textBoxes = registeredLayerAdapters.get('textbox');
  if (textBoxes) inputs.textBoxes = textBoxes.getItems();
  const shapes = registeredLayerAdapters.get('shape');
  if (shapes) inputs.shapes = shapes.getItems();
  const arrows = registeredLayerAdapters.get('arrow');
  if (arrows) inputs.arrows = arrows.getItems();
  const annotations = registeredLayerAdapters.get('annotation');
  if (annotations) inputs.annotations = annotations.getItems();
  return inputs;
}

export function getRegisteredLayerOrderedList(): LayerItemEntry[] {
  return buildOrderedLayerList(getRegisteredLayerInputs());
}

/**
 * Allocates the strictly next highest shared zIndex across all registered stores.
 */
export function allocateTopLayerZ(localItems?: ReadonlyArray<{ zIndex: number }>): number {
  for (const adapter of registeredLayerAdapters.values()) {
    syncZOrderWatermark(adapter.getItems());
  }
  return allocateNextZIndex(localItems);
}

/**
 * Applies a batch of cross-store `zIndex` updates cleanly per store.
 */
export function applyLayerZPatchesToStores(
  patches: ReadonlyArray<LayerZPatch>,
  direction: 'newZ' | 'oldZ' = 'newZ'
): boolean {
  if (patches.length === 0) return true;
  const byKind = new Map<LayerItemKind, Map<string, number>>();
  for (const patch of patches) {
    const val = direction === 'newZ' ? patch.newZ : patch.oldZ;
    let map = byKind.get(patch.ref.kind);
    if (!map) {
      map = new Map<string, number>();
      byKind.set(patch.ref.kind, map);
    }
    map.set(patch.ref.id, val);
  }

  let allSaved = true;
  for (const [kind, map] of byKind.entries()) {
    const adapter = registeredLayerAdapters.get(kind);
    if (adapter && !adapter.applyZMap(map)) {
      allSaved = false;
    }
  }
  return allSaved;
}

/**
 * Computes and applies any neighbor zIndex shifts required so a duplicated item is placed
 * directly above `originalId` in the combined stacking sequence.
 */
export function allocateDuplicateLayerZ(
  kind: LayerItemKind,
  originalId: string,
  localFallbackItems?: ReadonlyArray<ZOrderedItem>
): number {
  const ordered = getRegisteredLayerOrderedList();
  if (ordered.length === 0) {
    return allocateTopLayerZ(localFallbackItems);
  }
  const { duplicateZ, patches } = computeDuplicateInsertZ(ordered, {
    kind,
    id: originalId,
  });
  if (patches.length > 0) {
    applyLayerZPatchesToStores(patches, 'newZ');
    notifyLayerRenormalized({ kind: 'duplicate-shift', patches });
  }
  return duplicateZ;
}

