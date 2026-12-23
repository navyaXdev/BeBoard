import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import type { PinnedDocument } from '../types/document';
import { BOARD_FRONT_Z, NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
import { MAX_ROPES } from '../types/rope';
import {
  DEFAULT_TEXTBOX_ALIGN,
  DEFAULT_TEXTBOX_BORDER_STYLE,
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  TEXTBOX_DEFAULT_BORDER_COLOR,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  type BoardTextBox,
} from '../types/textBox';
import { useBoardStore } from '../store/useBoardStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import {
  LAYER_ITEM_RENDER_ORDER_BASE,
  LAYER_MAX_ITEM_CAPACITY,
  LAYER_MIGRATION_STORAGE_KEY,
  LAYER_SLOTS_PER_RANK,
  LAYER_Z_MIN,
  LAYER_Z_SPAN,
  RAISE_ON_INTERACT,
  ROPE_BASE_RENDER_ORDER,
  ROPE_MODE_OUTLINE_RENDER_ORDER,
  ROPE_PREVIEW_RENDER_ORDER,
  ROPE_PROXY_RENDER_ORDER,
  ROPE_SHADOW_RENDER_ORDER,
  ROPE_SLOTS_PER_ROPE,
  SELECTION_OVERLAY_RENDER_ORDER,
  type LayerItemEntry,
  buildOrderedLayerList,
  computeDuplicateInsertZ,
  computeInitialLayerMigration,
  computeLayerOrderMutation,
  computeLayerRankState,
  layerSlot,
  makeLayerKey,
  readLayerMigrationFlag,
  runInitialLayerMigration,
} from './layerOrder';
import { Z_RENORMALIZE_THRESHOLD, resetZOrderWatermarkForTests } from './zOrder';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  } as Storage;
  vi.stubGlobal('window', { localStorage: storage });
  return { map, storage };
}

function makeNote(id: string, zIndex: number, createdAt = 100): StickyNote {
  return {
    id,
    text: `Note ${id}`,
    color: 'yellow',
    x: 0,
    y: 0,
    rotation: 0,
    zIndex,
    createdAt,
    ...NEW_NOTE_FORMAT,
    runs: [],
    blocks: [{ type: 'text', checked: false }],
  };
}

function makePhoto(id: string, zIndex: number, createdAt = 100): PinnedPhoto {
  return {
    id,
    imageId: `img-${id}`,
    caption: '',
    x: 1,
    y: 1,
    width: 3.2,
    aspect: 4 / 3,
    rotation: 0,
    zIndex,
    createdAt,
  };
}

function makeDoc(id: string, zIndex: number, createdAt = 100): PinnedDocument {
  return {
    id,
    documentId: `file-${id}`,
    pages: [1, 2],
    firstPageAspect: 1.3,
    x: -1,
    y: 0.5,
    width: 3.4,
    rotation: 0,
    zIndex,
    createdAt,
  };
}

function makeTextBox(id: string, zIndex: number, createdAt = 100): BoardTextBox {
  return {
    id,
    text: `Text ${id}`,
    x: 0,
    y: -1,
    width: 2.5,
    height: 0.8,
    fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
    fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
    color: TEXTBOX_DEFAULT_COLOR,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
    align: DEFAULT_TEXTBOX_ALIGN,
    backgroundColor: null,
    borderStyle: DEFAULT_TEXTBOX_BORDER_STYLE,
    borderColor: TEXTBOX_DEFAULT_BORDER_COLOR,
    textStrokeColor: null,
    runs: [],
    blocks: [{ type: 'text', checked: false }],
    zIndex,
    createdAt,
  };
}

function applyPatchesToEntries(
  entries: LayerItemEntry[],
  patches: ReturnType<typeof computeLayerOrderMutation>
): LayerItemEntry[] {
  const byKey = new Map(patches.map((p) => [makeLayerKey(p.ref.kind, p.ref.id), p.newZ]));
  return entries
    .map((e) => {
      const nextZ = byKey.get(makeLayerKey(e.kind, e.id));
      return nextZ !== undefined ? { ...e, zIndex: nextZ } : e;
    })
    .sort((a, b) => a.zIndex - b.zIndex || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

describe('layerOrder — cross-object ordering, slots, migration, and store rules', () => {
  beforeEach(() => {
    createMemoryStorage();
    resetZOrderWatermarkForTests();
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
      draggingHandle: null,
      dragStartBounds: null,
    });
    useNotesStore.setState({
      notes: [],
      selectedNoteId: null,
      editingNoteId: null,
      draggingNoteId: null,
    });
    usePhotosStore.setState({
      photos: [],
      selectedPhotoId: null,
      draggingPhotoId: null,
      resizingPhotoId: null,
    });
    useDocumentsStore.setState({
      files: [],
      pinnedDocs: [],
      selectedDocumentId: null,
      draggingDocumentId: null,
      resizingDocumentId: null,
      isDocumentsDialogOpen: false,
      pickerSession: null,
    });
    useTextBoxesStore.setState({
      textBoxes: [],
      past: [],
      future: [],
      metadataParsedOk: true,
      selectedTextBoxId: null,
      editingTextBoxId: null,
      editingDraftBefore: null,
      editingIsNew: false,
      draggingTextBoxId: null,
      dragBeforeSnapshot: null,
      statusMessage: null,
    });
  });

  it('orders mixed kinds deterministically with (zIndex, createdAt, id) tie-breaks and supports all reorder ops', () => {
    const ordered = buildOrderedLayerList({
      notes: [makeNote('n-b', 10, 200), makeNote('n-a', 10, 200)],
      photos: [makePhoto('p-1', 10, 150)],
      docs: [makeDoc('d-1', 20, 100)],
      textBoxes: [makeTextBox('tb-1', 5, 50)],
      annotations: [{ id: 'ann-1', zIndex: 30, createdAt: 300 }],
    });

    expect(ordered.map((e) => `${e.kind}:${e.id}`)).toEqual([
      'textbox:tb-1',
      'photo:p-1',
      'note:n-a',
      'note:n-b',
      'document:d-1',
      'annotation:ann-1',
    ]);

    // Clean strictly increasing base order across all 5 kinds
    const clean: LayerItemEntry[] = [
      { kind: 'textbox', id: 'tb-1', zIndex: 1, createdAt: 10 },
      { kind: 'annotation', id: 'a-1', zIndex: 2, createdAt: 20 },
      { kind: 'note', id: 'n-1', zIndex: 3, createdAt: 30 },
      { kind: 'photo', id: 'p-1', zIndex: 4, createdAt: 40 },
      { kind: 'document', id: 'd-1', zIndex: 5, createdAt: 50 },
    ];

    // Forward / Backward
    const fwd = applyPatchesToEntries(
      clean,
      computeLayerOrderMutation(clean, [{ kind: 'textbox', id: 'tb-1' }], 'forward')
    );
    expect(fwd.map((e) => e.id)).toEqual(['a-1', 'tb-1', 'n-1', 'p-1', 'd-1']);

    const bwd = applyPatchesToEntries(
      clean,
      computeLayerOrderMutation(clean, [{ kind: 'document', id: 'd-1' }], 'backward')
    );
    expect(bwd.map((e) => e.id)).toEqual(['tb-1', 'a-1', 'n-1', 'd-1', 'p-1']);

    // Multi-selection preserves relative internal order for front, back, and moveToIndex
    const multiFront = applyPatchesToEntries(
      clean,
      computeLayerOrderMutation(
        clean,
        [
          { kind: 'note', id: 'n-1' },
          { kind: 'textbox', id: 'tb-1' },
        ],
        'front'
      )
    );
    expect(multiFront.map((e) => e.id)).toEqual(['a-1', 'p-1', 'd-1', 'tb-1', 'n-1']);

    const multiBack = applyPatchesToEntries(
      clean,
      computeLayerOrderMutation(
        clean,
        [
          { kind: 'document', id: 'd-1' },
          { kind: 'note', id: 'n-1' },
        ],
        'back'
      )
    );
    expect(multiBack.map((e) => e.id)).toEqual(['n-1', 'd-1', 'tb-1', 'a-1', 'p-1']);

    const moved = applyPatchesToEntries(
      clean,
      computeLayerOrderMutation(
        clean,
        [
          { kind: 'textbox', id: 'tb-1' },
          { kind: 'photo', id: 'p-1' },
        ],
        { type: 'moveToIndex', targetIndex: 1 }
      )
    );
    expect(moved.map((e) => e.id)).toEqual(['a-1', 'tb-1', 'p-1', 'n-1', 'd-1']);

    // Boundary no-ops & full-selection no-op
    expect(computeLayerOrderMutation(clean, [{ kind: 'textbox', id: 'tb-1' }], 'back')).toEqual([]);
    expect(computeLayerOrderMutation(clean, [{ kind: 'textbox', id: 'tb-1' }], 'backward')).toEqual([]);
    expect(computeLayerOrderMutation(clean, [{ kind: 'document', id: 'd-1' }], 'front')).toEqual([]);
    expect(computeLayerOrderMutation(clean, [{ kind: 'document', id: 'd-1' }], 'forward')).toEqual([]);
    expect(computeLayerOrderMutation(clean, [], 'front')).toEqual([]);
    expect(
      computeLayerOrderMutation(
        clean,
        clean.map((e) => ({ kind: e.kind, id: e.id })),
        { type: 'moveToIndex', targetIndex: 2 }
      )
    ).toEqual([]);
  });

  it('renormalizes ties or threshold-exceeding zIndex to 1..N and inserts duplicates directly above original', () => {
    const tied: LayerItemEntry[] = [
      { kind: 'textbox', id: 'tb-1', zIndex: 5, createdAt: 1 },
      { kind: 'note', id: 'n-1', zIndex: 5, createdAt: 2 },
      { kind: 'photo', id: 'p-1', zIndex: Z_RENORMALIZE_THRESHOLD + 5, createdAt: 3 },
    ];
    const patches = computeLayerOrderMutation(
      tied,
      [{ kind: 'textbox', id: 'tb-1' }],
      'forward'
    );
    const reordered = applyPatchesToEntries(tied, patches);
    expect(reordered.map((e) => `${e.id}:${e.zIndex}`)).toEqual(['n-1:1', 'tb-1:2', 'p-1:3']);

    // Duplicate with gap >= 2 uses midpoint without touching neighbors
    const spaced: LayerItemEntry[] = [
      { kind: 'note', id: 'n-1', zIndex: 10, createdAt: 1 },
      { kind: 'photo', id: 'p-1', zIndex: 14, createdAt: 2 },
    ];
    const midDup = computeDuplicateInsertZ(spaced, { kind: 'note', id: 'n-1' });
    expect(midDup.patches).toEqual([]);
    expect(midDup.duplicateZ).toBe(12);
    expect(midDup.duplicateZ).toBeGreaterThan(10);
    expect(midDup.duplicateZ).toBeLessThan(14);

    // Duplicate with tight gap == 1 cleanly shifts to 1..N+1 keeping duplicate right above original
    const tight: LayerItemEntry[] = [
      { kind: 'note', id: 'n-1', zIndex: 1, createdAt: 1 },
      { kind: 'photo', id: 'p-1', zIndex: 2, createdAt: 2 },
      { kind: 'document', id: 'd-1', zIndex: 3, createdAt: 3 },
    ];
    const tightDup = computeDuplicateInsertZ(tight, { kind: 'note', id: 'n-1' });
    expect(tightDup.duplicateZ).toBe(2);
    expect(tightDup.patches).toEqual([
      { ref: { kind: 'photo', id: 'p-1' }, oldZ: 2, newZ: 3 },
      { ref: { kind: 'document', id: 'd-1' }, oldZ: 3, newZ: 4 },
    ]);
  });

  it('bounds layerSlot z <= 0.30u above board across 1, 72, 690, and 840 items, with rope renderOrder strictly above max capacity', () => {
    for (const total of [1, 72, 690, 840]) {
      let prevZ = BOARD_FRONT_Z;
      let prevRenderOrder = -Infinity;

      for (let r = 0; r < total; r++) {
        const slot = layerSlot(r, r % 2 === 0 ? 'note' : 'textbox', total);
        expect(slot.z).toBeGreaterThan(prevZ);
        expect(slot.z - BOARD_FRONT_Z).toBeLessThanOrEqual(0.30 + 1e-9);
        expect(slot.z).toBeLessThanOrEqual(LAYER_Z_MIN + LAYER_Z_SPAN + 1e-9);
        expect(slot.baseRenderOrder).toBeGreaterThan(prevRenderOrder);
        prevZ = slot.z;
        prevRenderOrder = slot.baseRenderOrder;
      }
    }

    const maxItemTopSlot =
      LAYER_ITEM_RENDER_ORDER_BASE +
      (LAYER_MAX_ITEM_CAPACITY - 1) * LAYER_SLOTS_PER_RANK +
      (LAYER_SLOTS_PER_RANK - 1);
    expect(maxItemTopSlot).toBe(9609);
    expect(ROPE_SHADOW_RENDER_ORDER).toBeLessThan(LAYER_ITEM_RENDER_ORDER_BASE);
    expect(ROPE_PROXY_RENDER_ORDER).toBeGreaterThan(maxItemTopSlot);
    expect(ROPE_BASE_RENDER_ORDER).toBeGreaterThan(ROPE_PROXY_RENDER_ORDER);
    const maxRopeRenderOrder =
      ROPE_BASE_RENDER_ORDER + (MAX_ROPES - 1) * ROPE_SLOTS_PER_ROPE + (ROPE_SLOTS_PER_ROPE - 1);
    expect(ROPE_PREVIEW_RENDER_ORDER).toBeGreaterThan(maxRopeRenderOrder);
    expect(ROPE_MODE_OUTLINE_RENDER_ORDER).toBeGreaterThan(ROPE_PREVIEW_RENDER_ORDER);
    expect(SELECTION_OVERLAY_RENDER_ORDER).toBeGreaterThan(ROPE_MODE_OUTLINE_RENDER_ORDER);
  });

  it('migrates legacy items idempotently with textBoxes below pinned items, only when allParsedOk === true', () => {
    const { storage } = createMemoryStorage();

    // Partial load (corrupt/unparsed store) must skip migration completely with zero writes
    const blocked = computeInitialLayerMigration({
      notes: [makeNote('n1', 1, 10)],
      photos: [makePhoto('p1', 2, 20)],
      docs: [makeDoc('d1', 1, 30)],
      textBoxes: [makeTextBox('tb1', 5, 5)],
      allParsedOk: false,
      alreadyMigrated: false,
    });
    expect(blocked.shouldRun).toBe(false);
    expect(blocked.notePatches.size).toBe(0);
    expect(blocked.textBoxPatches.size).toBe(0);

    const applyNoteZ = vi.fn(() => true);
    const applyPhotoZ = vi.fn(() => true);
    const applyDocZ = vi.fn(() => true);
    const applyTextBoxZ = vi.fn(() => true);

    expect(
      runInitialLayerMigration({
        notes: [makeNote('n1', 1, 10)],
        photos: [makePhoto('p1', 2, 20)],
        docs: [makeDoc('d1', 1, 30)],
        textBoxes: [makeTextBox('tb1', 5, 5)],
        allParsedOk: false,
        applyNoteZ,
        applyPhotoZ,
        applyDocZ,
        applyTextBoxZ,
        storage,
      })
    ).toBe(false);
    expect(applyNoteZ).not.toHaveBeenCalled();
    expect(applyTextBoxZ).not.toHaveBeenCalled();
    expect(readLayerMigrationFlag(storage)).toBe(false);

    // If a store persistence write fails, migration flag must NOT be written
    const failingDocWrite = vi.fn(() => false);
    expect(
      runInitialLayerMigration({
        notes: [makeNote('n1', 1, 10)],
        photos: [makePhoto('p1', 2, 20)],
        docs: [makeDoc('d1', 1, 30)],
        textBoxes: [makeTextBox('tb1', 5, 5)],
        allParsedOk: true,
        applyNoteZ,
        applyPhotoZ,
        applyDocZ: failingDocWrite,
        applyTextBoxZ,
        storage,
      })
    ).toBe(false);
    expect(readLayerMigrationFlag(storage)).toBe(false);

    // Valid startup migration places textBoxes strictly below existing Notes/Photos/Docs
    const plan = computeInitialLayerMigration({
      notes: [makeNote('n1', 1, 10)],
      photos: [makePhoto('p1', 2, 20)],
      docs: [makeDoc('d1', 1, 30)],
      textBoxes: [makeTextBox('tb1', 99, 5), makeTextBox('tb2', 88, 2)],
      allParsedOk: true,
      alreadyMigrated: false,
    });
    expect(plan.shouldRun).toBe(true);
    expect(plan.textBoxPatches.get('tb2')).toBe(1);
    expect(plan.textBoxPatches.get('tb1')).toBe(2);
    expect(plan.notePatches.get('n1')).toBe(3);
    expect(plan.docPatches.get('d1')).toBe(4);
    expect(plan.photoPatches.get('p1')).toBe(5);
    expect(plan.highestZ).toBe(5);

    expect(
      runInitialLayerMigration({
        notes: [makeNote('n1', 1, 10)],
        photos: [makePhoto('p1', 2, 20)],
        docs: [makeDoc('d1', 1, 30)],
        textBoxes: [makeTextBox('tb1', 99, 5)],
        allParsedOk: true,
        applyNoteZ,
        applyPhotoZ,
        applyDocZ,
        applyTextBoxZ,
        storage,
      })
    ).toBe(true);
    expect(storage.getItem(LAYER_MIGRATION_STORAGE_KEY)).toBe('1');

    // Second run is a clean idempotent no-op
    applyNoteZ.mockClear();
    expect(
      runInitialLayerMigration({
        notes: [makeNote('n1', 3, 10)],
        photos: [makePhoto('p1', 4, 20)],
        docs: [makeDoc('d1', 5, 30)],
        textBoxes: [makeTextBox('tb1', 1, 5)],
        allParsedOk: true,
        applyNoteZ,
        applyPhotoZ,
        applyDocZ,
        applyTextBoxZ,
        storage,
      })
    ).toBe(false);
    expect(applyNoteZ).not.toHaveBeenCalled();
  });

  it('preserves RAISE_ON_INTERACT = false across all stores, spawns new items on top, and inserts duplicates directly above original', () => {
    expect(RAISE_ON_INTERACT).toBe(false);

    useNotesStore.setState({ notes: [makeNote('n1', 2, 100)] });
    usePhotosStore.setState({ photos: [makePhoto('p1', 4, 101)] });
    useDocumentsStore.setState({
      files: [{ id: 'f1', title: 'Case.pdf', pageCount: 3, byteSize: 1000, createdAt: 50 }],
      pinnedDocs: [makeDoc('d1', 6, 102)],
    });
    useTextBoxesStore.setState({ textBoxes: [makeTextBox('tb1', 1, 99)] });

    // Interacting/selecting/dragging/editing never alters zIndex
    useNotesStore.getState().selectNote('n1');
    useNotesStore.getState().startNoteDrag('n1');
    useNotesStore.getState().startEditing('n1');
    expect(useNotesStore.getState().notes[0].zIndex).toBe(2);
    useNotesStore.getState().finishEditing('n1', 'Note n1');

    usePhotosStore.getState().selectPhoto('p1');
    usePhotosStore.getState().startPhotoDrag('p1');
    expect(usePhotosStore.getState().photos[0].zIndex).toBe(4);

    useDocumentsStore.getState().selectDocument('d1');
    useDocumentsStore.getState().startDocumentDrag('d1');
    expect(useDocumentsStore.getState().pinnedDocs[0].zIndex).toBe(6);

    useTextBoxesStore.getState().startEditing('tb1');
    useTextBoxesStore.getState().startDrag('tb1');
    expect(useTextBoxesStore.getState().textBoxes[0].zIndex).toBe(1);
    useTextBoxesStore.getState().endDrag();

    // Duplicating a back-ranked note places the copy directly above n1 (between n1 z=2 and p1 z=4 -> z=3)
    const dupNoteId = useNotesStore.getState().duplicateNote('n1', DEFAULT_BOUNDS)!;
    const dupNote = useNotesStore.getState().notes.find((n) => n.id === dupNoteId)!;
    expect(dupNote.zIndex).toBe(3);

    // Tight duplicate on tight neighbors shifts upper items cleanly so duplicate stays directly above original
    const dupTbId = useTextBoxesStore.getState().createTextBoxAt(2, 2, DEFAULT_BOUNDS)!.id;
    const createdTb = useTextBoxesStore.getState().textBoxes.find((b) => b.id === dupTbId)!;
    // Newly created text box spawns strictly above d1 (z=6)
    expect(createdTb.zIndex).toBeGreaterThan(6);

    // Newly pinned document spawns above createdTb
    const newDocId = useDocumentsStore
      .getState()
      .pinFromExistingDocument('f1', [1], 1.4, 0, 0, DEFAULT_BOUNDS)!;
    const newDoc = useDocumentsStore.getState().pinnedDocs.find((d) => d.id === newDocId)!;
    expect(newDoc.zIndex).toBeGreaterThan(createdTb.zIndex);

    // Duplicate photo with tight neighbors stays directly above p1 and below d1
    const dupPhotoId = usePhotosStore.getState().duplicatePhoto('p1', DEFAULT_BOUNDS)!;
    const dupPhoto = usePhotosStore.getState().photos.find((p) => p.id === dupPhotoId)!;
    const d1After = useDocumentsStore.getState().pinnedDocs.find((d) => d.id === 'd1')!;
    const p1After = usePhotosStore.getState().photos.find((p) => p.id === 'p1')!;
    expect(dupPhoto.zIndex).toBeGreaterThan(p1After.zIndex);
    expect(dupPhoto.zIndex).toBeLessThan(d1After.zIndex);

    // Duplicate pinned stack stays directly above d1 and below createdTb
    const dupDocId = useDocumentsStore.getState().duplicatePinnedStack('d1', DEFAULT_BOUNDS)!;
    const dupDoc = useDocumentsStore.getState().pinnedDocs.find((d) => d.id === dupDocId)!;
    const d1Now = useDocumentsStore.getState().pinnedDocs.find((d) => d.id === 'd1')!;
    const tbNow = useTextBoxesStore.getState().textBoxes.find((b) => b.id === dupTbId)!;
    expect(dupDoc.zIndex).toBeGreaterThan(d1Now.zIndex);
    expect(dupDoc.zIndex).toBeLessThan(tbNow.zIndex);
  });

  it('keeps unaffected item ranks stable when computing combined rank state', () => {
    const baseBefore = computeLayerRankState({
      notes: [makeNote('n1', 1, 10), makeNote('n2', 4, 11)],
      photos: [makePhoto('p1', 2, 12)],
      docs: [makeDoc('d1', 3, 13)],
      textBoxes: [makeTextBox('tb1', 5, 14)],
    });
    const baseMoved = computeLayerRankState({
      notes: [makeNote('n1', 1, 10), makeNote('n2', 4, 11)],
      photos: [makePhoto('p1', 3, 12)],
      docs: [makeDoc('d1', 2, 13)],
      textBoxes: [makeTextBox('tb1', 5, 14)],
    });

    // Only p1 and d1 swapped; n1, n2, tb1 retain their exact ranks
    expect(baseBefore.ranksByKey.get('note:n1')).toBe(baseMoved.ranksByKey.get('note:n1'));
    expect(baseBefore.ranksByKey.get('note:n2')).toBe(baseMoved.ranksByKey.get('note:n2'));
    expect(baseBefore.ranksByKey.get('textbox:tb1')).toBe(baseMoved.ranksByKey.get('textbox:tb1'));
    expect(baseMoved.ranksByKey.get('document:d1')).toBe(1);
    expect(baseMoved.ranksByKey.get('photo:p1')).toBe(2);
  });
});
