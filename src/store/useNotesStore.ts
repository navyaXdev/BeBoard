import { create } from 'zustand';
import type { BoardBounds } from '../types/board';
import {
  MAX_NOTE_CHARS,
  NOTE_COLOR_ORDER,
  type NoteColor,
  type StickyNote,
} from '../types/note';
import {
  clampNoteText,
  clampNoteToBoard,
  findNoteSpawnPosition,
} from '../utils/noteBounds';

export const NOTES_STORAGE_KEY = 'beboard.notes.v1';

function isValidNoteColor(value: unknown): value is NoteColor {
  return typeof value === 'string' && NOTE_COLOR_ORDER.includes(value as NoteColor);
}

export function loadNotesFromStorage(): StickyNote[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(NOTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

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
        valid.push({
          id: item.id,
          text: clampNoteText(item.text),
          color: item.color,
          x: item.x,
          y: item.y,
          rotation: item.rotation,
          zIndex: item.zIndex,
          createdAt: item.createdAt,
        });
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function saveNotesToStorage(notes: StickyNote[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

function createNoteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `note-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function randomTiltRad(): number {
  const deg = (Math.random() * 6) - 3; // -3deg to +3deg
  return (deg * Math.PI) / 180;
}

function nextMaxZ(notes: StickyNote[]): number {
  let max = 0;
  for (const n of notes) {
    if (n.zIndex > max) max = n.zIndex;
  }
  return max + 1;
}

interface NotesStoreState {
  notes: StickyNote[];
  selectedNoteId: string | null;
  editingNoteId: string | null;
  draggingNoteId: string | null;

  createNoteAt: (targetX: number, targetY: number, bounds: BoardBounds) => string;
  selectNote: (id: string | null) => void;
  bringToFront: (id: string) => void;
  startEditing: (id: string) => void;
  finishEditing: (id: string, finalText?: string) => void;
  updateNoteText: (id: string, text: string) => void;
  updateNoteColor: (id: string, color: NoteColor) => void;
  startNoteDrag: (id: string) => void;
  moveNoteTo: (id: string, x: number, y: number, bounds: BoardBounds) => void;
  endNoteDrag: () => void;
  deleteNote: (id: string) => void;
  clearSelection: () => void;
  hydrateNotes: () => void;
}

export const useNotesStore = create<NotesStoreState>((set, get) => ({
  notes: loadNotesFromStorage(),
  selectedNoteId: null,
  editingNoteId: null,
  draggingNoteId: null,

  createNoteAt: (targetX, targetY, bounds) => {
    const { notes, editingNoteId } = get();

    // If another note was being edited and was empty, remove it first
    const cleanedNotes =
      editingNoteId !== null
        ? notes.filter((n) => n.id !== editingNoteId || n.text.trim().length > 0)
        : notes;

    const pos = findNoteSpawnPosition(targetX, targetY, bounds, cleanedNotes);
    const id = createNoteId();
    const newNote: StickyNote = {
      id,
      text: '',
      color: 'yellow',
      x: pos.x,
      y: pos.y,
      rotation: randomTiltRad(),
      zIndex: nextMaxZ(cleanedNotes),
      createdAt: Date.now(),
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

    const topZ = nextMaxZ(notes);
    const nextNotes =
      target.zIndex === topZ - 1
        ? notes
        : notes.map((n) => (n.id === id ? { ...n, zIndex: topZ } : n));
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
    const topZ = nextMaxZ(notes);
    if (target.zIndex === topZ - 1) return;
    const nextNotes = notes.map((n) => (n.id === id ? { ...n, zIndex: topZ } : n));
    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
  },

  startEditing: (id) => {
    const { notes, editingNoteId } = get();
    let working = notes;
    if (editingNoteId && editingNoteId !== id) {
      working = notes.filter((n) => n.id !== editingNoteId || n.text.trim().length > 0);
    }
    const target = working.find((n) => n.id === id);
    if (!target) return;

    const topZ = nextMaxZ(working);
    const nextNotes = working.map((n) =>
      n.id === id ? { ...n, zIndex: Math.max(n.zIndex, topZ) } : n
    );
    saveNotesToStorage(nextNotes);
    set({
      notes: nextNotes,
      selectedNoteId: id,
      editingNoteId: id,
    });
  },

  finishEditing: (id, finalText) => {
    const { notes, editingNoteId, selectedNoteId } = get();
    if (editingNoteId !== id) return;

    const note = notes.find((n) => n.id === id);
    if (!note) {
      set({ editingNoteId: null });
      return;
    }

    const resolvedText = clampNoteText(finalText ?? note.text);
    if (resolvedText.trim().length === 0) {
      // Empty note is deleted when editing finishes
      const nextNotes = notes.filter((n) => n.id !== id);
      saveNotesToStorage(nextNotes);
      set({
        notes: nextNotes,
        editingNoteId: null,
        selectedNoteId: selectedNoteId === id ? null : selectedNoteId,
      });
      return;
    }

    const nextNotes = notes.map((n) =>
      n.id === id ? { ...n, text: resolvedText.slice(0, MAX_NOTE_CHARS) } : n
    );
    saveNotesToStorage(nextNotes);
    set({
      notes: nextNotes,
      editingNoteId: null,
    });
  },

  updateNoteText: (id, text) => {
    const capped = clampNoteText(text);
    const nextNotes = get().notes.map((n) =>
      n.id === id ? { ...n, text: capped } : n
    );
    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
  },

  updateNoteColor: (id, color) => {
    const nextNotes = get().notes.map((n) =>
      n.id === id ? { ...n, color } : n
    );
    saveNotesToStorage(nextNotes);
    set({ notes: nextNotes });
  },

  startNoteDrag: (id) => {
    const { notes } = get();
    const target = notes.find((n) => n.id === id);
    if (!target) return;

    const topZ = nextMaxZ(notes);
    const nextNotes =
      target.zIndex === topZ - 1
        ? notes
        : notes.map((n) => (n.id === id ? { ...n, zIndex: topZ } : n));
    set({
      notes: nextNotes,
      selectedNoteId: id,
      draggingNoteId: id,
    });
  },

  moveNoteTo: (id, x, y, bounds) => {
    const clamped = clampNoteToBoard(x, y, bounds);
    set((state) => ({
      notes: state.notes.map((n) =>
        n.id === id ? { ...n, x: clamped.x, y: clamped.y } : n
      ),
    }));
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
  },

  clearSelection: () => {
    const { editingNoteId } = get();
    if (editingNoteId) {
      get().finishEditing(editingNoteId);
    }
    set({ selectedNoteId: null });
  },

  hydrateNotes: () => {
    set({ notes: loadNotesFromStorage() });
  },
}));
