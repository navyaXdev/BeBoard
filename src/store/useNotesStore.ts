import { create } from 'zustand';
import type { BoardBounds } from '../types/board';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  DEFAULT_NOTE_FORMAT,
  MAX_NOTE_CHARS,
  NEW_NOTE_FORMAT,
  NOTE_ALIGN_ORDER,
  NOTE_COLOR_ORDER,
  NOTE_FONT_ORDER,
  NOTE_SIZE_ORDER,
  NOTE_TEXT_SIZES,
  type NoteAlign,
  type NoteColor,
  type NoteFontFamily,
  type NoteSize,
  type NoteTextSize,
  type StickyNote,
  type StickyNoteUpdatePatch,
} from '../types/note';
import {
  addRecentColor,
  loadRecentColors,
  normalizeHexColor,
  sanitizeNoteTextColor,
  saveRecentColors,
} from '../utils/noteColors';
import { normalizeRuns } from '../utils/noteRuns';
import {
  createDefaultBlock,
  deleteDoneLines,
  normalizeBlocks,
  toggleBlockCheckAt,
  uncheckAllBlocks,
} from '../utils/noteBlocks';
import type { ColorRun, NoteBlock } from '../types/note';
import {
  clampNoteText,
  clampNoteToBoard,
  findNoteSpawnPosition,
} from '../utils/noteBounds';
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

export const NOTES_STORAGE_KEY = 'beboard.notes.v1';

function isValidNoteColor(value: unknown): value is NoteColor {
  return typeof value === 'string' && NOTE_COLOR_ORDER.includes(value as NoteColor);
}

function sanitizeTextSize(value: unknown): NoteTextSize {
  return typeof value === 'string' &&
    NOTE_TEXT_SIZES.some((s) => s.id === value)
    ? (value as NoteTextSize)
    : DEFAULT_NOTE_FORMAT.textSize;
}

function sanitizeFontFamily(value: unknown): NoteFontFamily {
  return typeof value === 'string' &&
    NOTE_FONT_ORDER.includes(value as NoteFontFamily)
    ? (value as NoteFontFamily)
    : DEFAULT_NOTE_FORMAT.fontFamily;
}

function sanitizeTextColor(value: unknown): string {
  return sanitizeNoteTextColor(value);
}

function sanitizeAlign(value: unknown): NoteAlign {
  return typeof value === 'string' &&
    NOTE_ALIGN_ORDER.includes(value as NoteAlign)
    ? (value as NoteAlign)
    : DEFAULT_NOTE_FORMAT.align;
}

function sanitizeNoteSize(value: unknown): NoteSize {
  return typeof value === 'string' &&
    NOTE_SIZE_ORDER.includes(value as NoteSize)
    ? (value as NoteSize)
    : DEFAULT_NOTE_FORMAT.noteSize;
}

export function loadNotesFromStorageWithStatus(): {
  notes: StickyNote[];
  parsedOk: boolean;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { notes: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(NOTES_STORAGE_KEY);
    if (raw === null) return { notes: [], parsedOk: true };
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { notes: [], parsedOk: false };

    const valid: StickyNote[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        item.id.length > 0 &&
        typeof item.text === 'string' &&
        isValidNoteColor(item.color) &&
        typeof item.x === 'number' &&
        Number.isFinite(item.x) &&
        typeof item.y === 'number' &&
        Number.isFinite(item.y) &&
        typeof item.rotation === 'number' &&
        Number.isFinite(item.rotation) &&
        typeof item.zIndex === 'number' &&
        Number.isFinite(item.zIndex) &&
        typeof item.createdAt === 'number' &&
        Number.isFinite(item.createdAt)
      ) {
        // Migrate legacy notes cleanly: backfill missing or invalid formatting fields, runs & blocks
        const clampedText = clampNoteText(item.text);
        const migratedColor = sanitizeTextColor(item.textColor);
        const migratedRuns = Array.isArray(item.runs)
          ? normalizeRuns(item.runs, clampedText.length, migratedColor)
          : [];
        const migratedBlocks = normalizeBlocks(item.blocks, clampedText);
        valid.push({
          id: item.id,
          text: clampedText,
          color: item.color,
          x: item.x,
          y: item.y,
          rotation: item.rotation,
          zIndex: item.zIndex,
          createdAt: item.createdAt,
          textSize: sanitizeTextSize(item.textSize),
          fontFamily: sanitizeFontFamily(item.fontFamily),
          bold: typeof item.bold === 'boolean' ? item.bold : DEFAULT_NOTE_FORMAT.bold,
          italic: typeof item.italic === 'boolean' ? item.italic : DEFAULT_NOTE_FORMAT.italic,
          textColor: migratedColor,
          runs: migratedRuns,
          blocks: migratedBlocks,
          align: sanitizeAlign(item.align),
          noteSize: sanitizeNoteSize(item.noteSize),
        });
      }
    }
    syncZOrderWatermark(valid);
    return { notes: valid, parsedOk: true };
  } catch {
    return { notes: [], parsedOk: false };
  }
}

export function loadNotesFromStorage(): StickyNote[] {
  return loadNotesFromStorageWithStatus().notes;
}

function saveNotesToStorage(notes: StickyNote[]): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    return false;
  }
}

function createNoteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `note-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function randomTiltRad(): number {
  const deg = Math.random() * 6 - 3; // -3deg to +3deg
  return (deg * Math.PI) / 180;
}

function nextMaxZ(notes: StickyNote[]): number {
  return allocateNextZIndex(notes);
}

interface NotesStoreState {
  notes: StickyNote[];
  metadataParsedOk: boolean;
  recentColors: string[];
  selectedNoteId: string | null;
  editingNoteId: string | null;
  draggingNoteId: string | null;
  isColorPopoverOpen: boolean;

  setColorPopoverOpen: (open: boolean) => void;

  createNoteAt: (targetX: number, targetY: number, bounds: BoardBounds) => string;
  selectNote: (id: string | null) => void;
  bringToFront: (id: string) => void;
  startEditing: (id: string) => void;
  finishEditing: (
    id: string,
    finalText?: string,
    finalTextColor?: string,
    finalRuns?: ColorRun[],
    finalBlocks?: NoteBlock[]
  ) => void;
  updateNote: (
    id: string,
    patch: StickyNoteUpdatePatch,
    bounds?: BoardBounds
  ) => void;
  updateNoteText: (id: string, text: string) => void;
  updateNoteColor: (id: string, color: NoteColor) => void;
  applyCustomTextColor: (id: string, hex: string) => boolean;
  recordCustomColor: (hex: string) => void;
  toggleNoteCheck: (id: string, lineIndex: number) => void;
  uncheckAllNoteChecks: (id: string) => void;
  deleteDoneNoteLines: (id: string) => void;
  duplicateNote: (
    id: string,
    bounds: BoardBounds,
    currentDraftText?: string,
    currentTextColor?: string,
    currentRuns?: ColorRun[],
    currentBlocks?: NoteBlock[]
  ) => string | null;
  startNoteDrag: (id: string) => void;
  moveNoteTo: (id: string, x: number, y: number, bounds: BoardBounds) => void;
  endNoteDrag: () => void;
  deleteNote: (id: string) => void;
  clearSelection: () => void;
  hydrateNotes: () => void;
  renormalizeZIndices: (map: Map<string, number>) => boolean;
  applyNotesBatch: (
    notes: ReadonlyArray<StickyNote>,
    options?: { persist?: boolean }
  ) => boolean;
}

const initialNotesLoad = loadNotesFromStorageWithStatus();

export const useNotesStore = create<NotesStoreState>((set, get) => ({
  notes: initialNotesLoad.notes,
  metadataParsedOk: initialNotesLoad.parsedOk,
  recentColors: loadRecentColors(),
  selectedNoteId: null,
  editingNoteId: null,
  draggingNoteId: null,
  isColorPopoverOpen: false,

  setColorPopoverOpen: (open) => set({ isColorPopoverOpen: open }),

  createNoteAt: (targetX, targetY, bounds) => {
    const { notes, editingNoteId } = get();

    let removedEmptyId: string | null = null;
    const cleanedNotes =
      editingNoteId !== null
        ? notes.filter((n) => {
            if (n.id === editingNoteId && n.text.trim().length === 0) {
              removedEmptyId = n.id;
              return false;
            }
            return true;
          })
        : notes;
    if (removedEmptyId) {
      notifyItemDeleted('note', removedEmptyId);
    }

    const pos = findNoteSpawnPosition(
      targetX,
      targetY,
      bounds,
      cleanedNotes,
      NEW_NOTE_FORMAT.noteSize
    );
    const id = createNoteId();
    const newNote: StickyNote = {
      id,
      text: '',
      color: 'yellow',
      x: pos.x,
      y: pos.y,
      rotation: randomTiltRad(),
      zIndex: allocateTopLayerZ(cleanedNotes),
      createdAt: Date.now(),
      ...NEW_NOTE_FORMAT,
      runs: [],
      blocks: [createDefaultBlock()],
    };

    const nextNotes = [...cleanedNotes, newNote];
    saveNotesToStorage(nextNotes);
    set({
      notes: nextNotes,
      selectedNoteId: id,
      editingNoteId: id,
      draggingNoteId: null,
    });
    return id;
  },

  selectNote: (id) => {
    if (!id) {
      set({ selectedNoteId: null });
      return;
    }
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;

    if (!RAISE_ON_INTERACT) {
      set({ selectedNoteId: id });
      return;
    }

    const nextNotes =
      target.zIndex >= peekZOrderWatermark()
        ? notes
        : (() => {
            const topZ = nextMaxZ(notes);
            return notes.map((n) => (n.id === id ? { ...n, zIndex: topZ } : n));
          })();
    if (nextNotes !== notes) {
      saveNotesToStorage(nextNotes);
    }
    set({
      notes: nextNotes,
      selectedNoteId: id,
    });
  },

  bringToFront: (id) => {
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    if (target.zIndex >= peekZOrderWatermark()) return;
    const topZ = allocateTopLayerZ(notes);
    const nextNotes = notes.map((n) => (n.id === id ? { ...n, zIndex: topZ } : n));
    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
    emitConnectorObjectChanged('note', id);
  },

  startEditing: (id) => {
    const { notes, editingNoteId } = get();
    let working = notes;
    if (editingNoteId && editingNoteId !== id) {
      working = notes.filter((n) => n.id !== editingNoteId || n.text.trim().length > 0);
    }
    const target = working.find((n) => n.id === id);
    if (!target) return;

    const shouldBump = RAISE_ON_INTERACT && target.zIndex < peekZOrderWatermark();
    const topZ = shouldBump ? nextMaxZ(working) : target.zIndex;
    const nextNotes = shouldBump
      ? working.map((n) => (n.id === id ? { ...n, zIndex: topZ } : n))
      : working;
    if (nextNotes !== notes) {
      saveNotesToStorage(nextNotes);
    }
    set({
      notes: nextNotes,
      selectedNoteId: id,
      editingNoteId: id,
    });
  },

  finishEditing: (id, finalText, finalTextColor, finalRuns, finalBlocks) => {
    const { notes, recentColors, editingNoteId, selectedNoteId } = get();
    if (editingNoteId !== id) return;

    const note = notes.find((n) => n.id === id);
    if (!note) {
      set({ editingNoteId: null });
      return;
    }

    const resolvedText = clampNoteText(finalText ?? note.text);
    if (resolvedText.trim().length === 0) {
      const nextNotes = notes.filter((n) => n.id !== id);
      saveNotesToStorage(nextNotes);
      set({
        notes: nextNotes,
        editingNoteId: null,
        selectedNoteId: selectedNoteId === id ? null : selectedNoteId,
      });
      notifyItemDeleted('note', id);
      return;
    }

    const resolvedColor =
      finalTextColor !== undefined
        ? sanitizeNoteTextColor(finalTextColor)
        : note.textColor;
    const resolvedRuns = normalizeRuns(
      finalRuns ?? note.runs,
      resolvedText.length,
      resolvedColor
    );
    const resolvedBlocks = normalizeBlocks(
      finalBlocks ?? note.blocks,
      resolvedText
    );

    let nextRecent = addRecentColor(recentColors, resolvedColor);
    for (const r of resolvedRuns) {
      nextRecent = addRecentColor(nextRecent, r.color);
    }
    if (nextRecent !== recentColors) {
      saveRecentColors(nextRecent);
    }

    const nextNotes = notes.map((n) =>
      n.id === id
        ? {
            ...n,
            text: resolvedText.slice(0, MAX_NOTE_CHARS),
            textColor: resolvedColor,
            runs: resolvedRuns,
            blocks: resolvedBlocks,
          }
        : n
    );
    saveNotesToStorage(nextNotes);
    set({
      notes: nextNotes,
      recentColors: nextRecent,
      editingNoteId: null,
    });
  },

  updateNote: (id, patch, bounds) => {
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;

    // Update only the explicitly passed fields; preserve user's bold/italic choices across font changes
    const nextText =
      patch.text !== undefined ? clampNoteText(patch.text) : target.text;
    const nextColor =
      patch.color !== undefined && isValidNoteColor(patch.color)
        ? patch.color
        : target.color;
    const nextTextSize =
      patch.textSize !== undefined
        ? sanitizeTextSize(patch.textSize)
        : target.textSize;
    const nextFontFamily =
      patch.fontFamily !== undefined
        ? sanitizeFontFamily(patch.fontFamily)
        : target.fontFamily;
    const nextBold =
      typeof patch.bold === 'boolean' ? patch.bold : target.bold;
    const nextItalic =
      typeof patch.italic === 'boolean' ? patch.italic : target.italic;
    const nextTextColor =
      patch.textColor !== undefined
        ? sanitizeTextColor(patch.textColor)
        : target.textColor;
    const nextRuns = normalizeRuns(
      patch.runs !== undefined ? patch.runs : target.runs,
      nextText.length,
      nextTextColor
    );
    const nextBlocks = normalizeBlocks(
      patch.blocks !== undefined ? patch.blocks : target.blocks,
      nextText
    );
    const nextAlign =
      patch.align !== undefined ? sanitizeAlign(patch.align) : target.align;
    const nextNoteSize =
      patch.noteSize !== undefined
        ? sanitizeNoteSize(patch.noteSize)
        : target.noteSize;

    // Re-clamp position using the new real note size if board bounds are supplied
    const clampedPos = bounds
      ? clampNoteToBoard(target.x, target.y, bounds, nextNoteSize)
      : { x: target.x, y: target.y };

    const nextNotes = notes.map((n) =>
      n.id === id
        ? {
            ...n,
            text: nextText,
            color: nextColor,
            textSize: nextTextSize,
            fontFamily: nextFontFamily,
            bold: nextBold,
            italic: nextItalic,
            textColor: nextTextColor,
            runs: nextRuns,
            blocks: nextBlocks,
            align: nextAlign,
            noteSize: nextNoteSize,
            x: clampedPos.x,
            y: clampedPos.y,
          }
        : n
    );

    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
    emitConnectorObjectChanged('note', id);
  },

  updateNoteText: (id, text) => {
    get().updateNote(id, { text });
  },

  updateNoteColor: (id, color) => {
    get().updateNote(id, { color });
  },

  applyCustomTextColor: (id, hex) => {
    const normalized = normalizeHexColor(hex);
    if (!normalized) return false;
    get().recordCustomColor(normalized);
    get().updateNote(id, { textColor: normalized });
    return true;
  },

  recordCustomColor: (hex) => {
    const normalized = normalizeHexColor(hex);
    if (!normalized) return;
    const { recentColors } = get();
    const nextRecent = addRecentColor(recentColors, normalized);
    if (nextRecent !== recentColors) {
      saveRecentColors(nextRecent);
      set({ recentColors: nextRecent });
    }
  },

  toggleNoteCheck: (id, lineIndex) => {
    // Only toggles checkbox state + saves; never selects, alters zIndex, or opens the editor
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    const normBlocks = normalizeBlocks(target.blocks, target.text);
    if (normBlocks[lineIndex]?.type !== 'check') return;
    const nextBlocks = toggleBlockCheckAt(normBlocks, lineIndex);
    const nextNotes = notes.map((n) =>
      n.id === id ? { ...n, blocks: nextBlocks } : n
    );
    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
    emitConnectorObjectChanged('note', id);
  },

  uncheckAllNoteChecks: (id) => {
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    const nextBlocks = uncheckAllBlocks(normalizeBlocks(target.blocks, target.text));
    const nextNotes = notes.map((n) =>
      n.id === id ? { ...n, blocks: nextBlocks } : n
    );
    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
    emitConnectorObjectChanged('note', id);
  },

  deleteDoneNoteLines: (id) => {
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;
    const res = deleteDoneLines(
      target.text,
      target.blocks,
      target.runs,
      target.textColor
    );
    const nextNotes = notes.map((n) =>
      n.id === id
        ? { ...n, text: res.text, blocks: res.blocks, runs: res.runs }
        : n
    );
    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
    emitConnectorObjectChanged('note', id);
  },

  duplicateNote: (id, bounds, currentDraftText, currentTextColor, currentRuns, currentBlocks) => {
    const { notes, recentColors } = get();
    const orig = notes.find((n) => n.id === id);
    if (!orig) return null;

    // Save any active edited text, default colour, runs & blocks on the original note first
    const savedText =
      currentDraftText !== undefined ? clampNoteText(currentDraftText) : orig.text;
    const savedColor =
      currentTextColor !== undefined
        ? sanitizeNoteTextColor(currentTextColor)
        : orig.textColor;
    const savedRuns = normalizeRuns(
      currentRuns ?? orig.runs,
      savedText.length,
      savedColor
    );
    const savedBlocks = normalizeBlocks(currentBlocks ?? orig.blocks, savedText);

    let nextRecent = addRecentColor(recentColors, savedColor);
    for (const r of savedRuns) {
      nextRecent = addRecentColor(nextRecent, r.color);
    }
    if (nextRecent !== recentColors) {
      saveRecentColors(nextRecent);
    }

    const updatedOriginal: StickyNote = {
      ...orig,
      text: savedText,
      textColor: savedColor,
      runs: savedRuns,
      blocks: savedBlocks,
    };
    const baseNotes = notes.map((n) => (n.id === id ? updatedOriginal : n));

    const pos = findNoteSpawnPosition(
      orig.x + 0.65,
      orig.y - 0.65,
      bounds,
      baseNotes,
      orig.noteSize
    );

    const copyId = createNoteId();
    const copy: StickyNote = {
      ...updatedOriginal,
      runs: savedRuns.map((r) => ({ ...r })),
      blocks: savedBlocks.map((b) => ({ ...b })),
      id: copyId,
      x: pos.x,
      y: pos.y,
      rotation: randomTiltRad(),
      zIndex: allocateDuplicateLayerZ('note', id, baseNotes),
      createdAt: Date.now(),
    };

    const refreshedBase = get().notes.map((n) => (n.id === id ? updatedOriginal : n));
    const nextNotes = [...refreshedBase, copy];
    saveNotesToStorage(nextNotes);
    set({
      notes: nextNotes,
      recentColors: nextRecent,
      selectedNoteId: copyId,
      editingNoteId: null,
    });
    return copyId;
  },

  startNoteDrag: (id) => {
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;

    if (!RAISE_ON_INTERACT) {
      set({
        selectedNoteId: id,
        draggingNoteId: id,
      });
      return;
    }

    const nextNotes =
      target.zIndex >= peekZOrderWatermark()
        ? notes
        : (() => {
            const topZ = nextMaxZ(notes);
            return notes.map((n) => (n.id === id ? { ...n, zIndex: topZ } : n));
          })();
    set({
      notes: nextNotes,
      selectedNoteId: id,
      draggingNoteId: id,
    });
  },

  moveNoteTo: (id, x, y, bounds) => {
    const target = get().notes.find((n) => n.id === id);
    const noteSize = target?.noteSize ?? 'medium';
    const clamped = clampNoteToBoard(x, y, bounds, noteSize);
    set((state) => ({
      notes: state.notes.map((n) =>
        n.id === id ? { ...n, x: clamped.x, y: clamped.y } : n
      ),
    }));
    emitConnectorObjectChanged('note', id);
  },

  endNoteDrag: () => {
    const { draggingNoteId, notes } = get();
    if (!draggingNoteId) return;
    saveNotesToStorage(notes);
    set({ draggingNoteId: null });
  },

  deleteNote: (id) => {
    const { notes, selectedNoteId, editingNoteId, draggingNoteId } = get();
    const nextNotes = notes.filter((n) => n.id !== id);
    saveNotesToStorage(nextNotes);
    set({
      notes: nextNotes,
      selectedNoteId: selectedNoteId === id ? null : selectedNoteId,
      editingNoteId: editingNoteId === id ? null : editingNoteId,
      draggingNoteId: draggingNoteId === id ? null : draggingNoteId,
    });
    notifyItemDeleted('note', id);
  },

  clearSelection: () => {
    const { editingNoteId } = get();
    if (editingNoteId) {
      get().finishEditing(editingNoteId);
    }
    set({ selectedNoteId: null });
  },

  hydrateNotes: () => {
    const loaded = loadNotesFromStorageWithStatus();
    set({
      notes: loaded.notes,
      metadataParsedOk: loaded.parsedOk,
      recentColors: loadRecentColors(),
      selectedNoteId: null,
      editingNoteId: null,
      draggingNoteId: null,
    });
  },

  renormalizeZIndices: (map) => {
    const { notes } = get();
    let changed = false;
    const nextNotes = notes.map((n) => {
      const nextZ = map.get(n.id);
      if (nextZ !== undefined && nextZ !== n.zIndex) {
        changed = true;
        return { ...n, zIndex: nextZ };
      }
      return n;
    });
    if (changed) {
      const saved = saveNotesToStorage(nextNotes);
      if (!saved) return false;
      set({ notes: nextNotes });
    }
    return true;
  },

  applyNotesBatch: (notes, options) => {
    const nextNotes = notes.map((n) => ({
      ...n,
      runs: n.runs.map((r) => ({ ...r })),
      blocks: n.blocks.map((b) => ({ ...b })),
    }));
    if (options?.persist !== false) {
      if (!saveNotesToStorage(nextNotes)) return false;
    }
    set({ notes: nextNotes });
    return true;
  },
}));

registerLayerStoreAdapter({
  kind: 'note',
  getItems: () => useNotesStore.getState().notes,
  applyZMap: (map) => useNotesStore.getState().renormalizeZIndices(map),
  getSelectedId: () => useNotesStore.getState().selectedNoteId,
  selectItem: (id) => {
    if (id === null) {
      useNotesStore.getState().clearSelection();
    } else {
      useNotesStore.getState().selectNote(id);
    }
  },
});
