import { create } from 'zustand';
import { type BoardBounds, DEFAULT_BOUNDS } from '../types/board';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';
import {
  type BoardTextBox,
  DEFAULT_TEXTBOX_ALIGN,
  DEFAULT_TEXTBOX_BORDER_STYLE,
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  MAX_TEXTBOXES,
  MAX_TEXTBOX_HISTORY,
  TEXTBOX_DEFAULT_BORDER_COLOR,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  TEXTBOX_MAX_HEIGHT,
  TEXTBOX_MAX_WIDTH,
  TEXTBOX_MIN_HEIGHT,
  TEXTBOX_MIN_WIDTH,
  TEXTBOX_STORAGE_KEY,
  type TextBoxAlign,
  type TextBoxBlock,
  type TextBoxBlockType,
  type TextBoxBorderStyle,
  type TextBoxFontFamily,
  type TextBoxFormatRun,
  type TextBoxTextStyle,
  clampWorldFontSize,
  getTextBoxStyleOption,
  isValidTextBoxAlign,
  isValidTextBoxBorderStyle,
  isValidTextBoxFontFamily,
  isValidTextBoxTextStyle,
} from '../types/textBox';
import { normalizeHexColor } from '../utils/noteColors';
import {
  RAISE_ON_INTERACT,
  allocateTopLayerZ,
  registerLayerStoreAdapter,
} from '../utils/layerOrder';
import { syncZOrderWatermark } from '../utils/zOrder';
import {
  emitConnectorObjectChanged,
  emitConnectorObjectDeleted,
  emitConnectorSnapshotDiff,
} from '../utils/connectorAnchors';
import {
  clampTextBoxText,
  clampTextBoxToBoard,
  estimateTextBoxWorldSize,
} from '../utils/textBoxBounds';
import {
  alignTextBoxBlocksToTextEdit,
  blocksEqual,
  deleteCompletedTextBoxChecks,
  normalizeTextBoxBlocks,
  toggleTextBoxBlockCheckAt,
  toggleTextBoxLinesBlockType,
  uncheckAllTextBoxBlocks,
} from '../utils/textBoxBlocks';
import {
  alignTextBoxRunsToTextEdit,
  applyTextBoxBoldToRange,
  applyTextBoxColorToRange,
  applyTextBoxFontSizeToRange,
  applyTextBoxFontToRange,
  applyTextBoxItalicToRange,
  applyTextBoxStrikeToRange,
  applyTextBoxTextStyleToRange,
  applyTextBoxUnderlineToRange,
  clearTextBoxFormattingInRange,
  normalizeTextBoxRuns,
} from '../utils/textBoxRuns';

function computeBoxSize(
  box: Pick<
    BoardTextBox,
    | 'text'
    | 'fontSize'
    | 'runs'
    | 'color'
    | 'fontFamily'
    | 'bold'
    | 'italic'
    | 'underline'
    | 'strike'
    | 'blocks'
    | 'textStyle'
    | 'backgroundColor'
    | 'borderStyle'
  >
): { width: number; height: number } {
  const hasChrome = Boolean(box.backgroundColor) || box.borderStyle !== 'none';
  return estimateTextBoxWorldSize(
    box.text,
    box.fontSize,
    box.runs,
    box.color,
    box.fontFamily,
    box.bold,
    box.italic,
    hasChrome,
    box.underline,
    box.textStyle,
    box.strike,
    box.blocks
  );
}

function createTextBoxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function sanitizeTextBoxEntry(raw: unknown, seenIds: Set<string>): BoardTextBox | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.length === 0 || seenIds.has(obj.id)) {
    return null;
  }
  if (
    typeof obj.x !== 'number' ||
    typeof obj.y !== 'number' ||
    !Number.isFinite(obj.x) ||
    !Number.isFinite(obj.y)
  ) {
    return null;
  }
  if (typeof obj.text !== 'string') return null;
  const clampedText = clampTextBoxText(obj.text);
  if (clampedText.trim().length === 0) return null;

  seenIds.add(obj.id);
  const fontSize =
    typeof obj.fontSize === 'number' && Number.isFinite(obj.fontSize)
      ? clampWorldFontSize(obj.fontSize)
      : TEXTBOX_DEFAULT_FONT_SIZE;
  const color =
    typeof obj.color === 'string'
      ? normalizeHexColor(obj.color) ?? TEXTBOX_DEFAULT_COLOR
      : TEXTBOX_DEFAULT_COLOR;
  const fontFamily = isValidTextBoxFontFamily(obj.fontFamily)
    ? obj.fontFamily
    : DEFAULT_TEXTBOX_FONT_FAMILY;
  const bold = typeof obj.bold === 'boolean' ? obj.bold : false;
  const italic = typeof obj.italic === 'boolean' ? obj.italic : false;
  const underline = typeof obj.underline === 'boolean' ? obj.underline : false;
  const strike = typeof obj.strike === 'boolean' ? obj.strike : false;
  const blocks = normalizeTextBoxBlocks(obj.blocks, clampedText);
  const textStyle = isValidTextBoxTextStyle(obj.textStyle)
    ? obj.textStyle
    : DEFAULT_TEXTBOX_TEXT_STYLE;
  const align = isValidTextBoxAlign(obj.align) ? obj.align : DEFAULT_TEXTBOX_ALIGN;
  const backgroundColor =
    typeof obj.backgroundColor === 'string'
      ? normalizeHexColor(obj.backgroundColor) ?? null
      : null;
  const borderStyle = isValidTextBoxBorderStyle(obj.borderStyle)
    ? obj.borderStyle
    : DEFAULT_TEXTBOX_BORDER_STYLE;
  const borderColor =
    typeof obj.borderColor === 'string'
      ? normalizeHexColor(obj.borderColor) ?? TEXTBOX_DEFAULT_BORDER_COLOR
      : TEXTBOX_DEFAULT_BORDER_COLOR;
  const textStrokeColor =
    typeof obj.textStrokeColor === 'string'
      ? normalizeHexColor(obj.textStrokeColor) ?? null
      : null;
  const runs = normalizeTextBoxRuns(
    Array.isArray(obj.runs) ? (obj.runs as Partial<TextBoxFormatRun>[]) : [],
    clampedText.length,
    color,
    fontFamily,
    bold,
    italic,
    underline,
    fontSize,
    textStyle,
    strike
  );
  const fallbackSize = computeBoxSize({
    text: clampedText,
    fontSize,
    runs,
    color,
    fontFamily,
    bold,
    italic,
    underline,
    strike,
    blocks,
    textStyle,
    backgroundColor,
    borderStyle,
  });
  const width =
    typeof obj.width === 'number' && Number.isFinite(obj.width)
      ? Math.max(TEXTBOX_MIN_WIDTH, Math.min(TEXTBOX_MAX_WIDTH, obj.width))
      : fallbackSize.width;
  const height =
    typeof obj.height === 'number' && Number.isFinite(obj.height)
      ? Math.max(TEXTBOX_MIN_HEIGHT, Math.min(TEXTBOX_MAX_HEIGHT, obj.height))
      : fallbackSize.height;
  const zIndex =
    typeof obj.zIndex === 'number' && Number.isFinite(obj.zIndex)
      ? obj.zIndex
      : 1;
  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
      ? obj.createdAt
      : Date.now();

  return {
    id: obj.id,
    text: clampedText,
    x: obj.x,
    y: obj.y,
    width,
    height,
    color,
    fontFamily,
    bold,
    italic,
    underline,
    strike,
    blocks,
    textStyle,
    align,
    backgroundColor,
    borderStyle,
    borderColor,
    textStrokeColor,
    runs,
    fontSize,
    zIndex,
    createdAt,
  };
}

export function loadTextBoxesFromStorage(): {
  textBoxes: BoardTextBox[];
  parsedOk: boolean;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { textBoxes: [], parsedOk: false };
    }
    const raw = readCaseStorageItem(TEXTBOX_STORAGE_KEY);
    if (raw === null) {
      return { textBoxes: [], parsedOk: true };
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { textBoxes: [], parsedOk: false };
    }
    const valid: BoardTextBox[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const box = sanitizeTextBoxEntry(item, seen);
      if (box) valid.push(box);
      if (valid.length >= MAX_TEXTBOXES) break;
    }
    syncZOrderWatermark(valid);
    return { textBoxes: valid, parsedOk: true };
  } catch {
    return { textBoxes: [], parsedOk: false };
  }
}

function saveTextBoxesToStorage(boxes: ReadonlyArray<BoardTextBox>): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return writeCaseStorageItem(TEXTBOX_STORAGE_KEY, JSON.stringify(boxes));
  } catch {
    return false;
  }
}

function cloneBox(box: BoardTextBox): BoardTextBox {
  return {
    ...box,
    runs: box.runs.map((r) => ({ ...r })),
    blocks: normalizeTextBoxBlocks(box.blocks, box.text).map((b) => ({ ...b })),
  };
}

function cloneBoxes(boxes: ReadonlyArray<BoardTextBox>): BoardTextBox[] {
  return boxes.map(cloneBox);
}

function runsEqual(
  a: ReadonlyArray<TextBoxFormatRun>,
  b: ReadonlyArray<TextBoxFormatRun>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].start !== b[i].start ||
      a[i].end !== b[i].end ||
      a[i].color !== b[i].color ||
      a[i].fontFamily !== b[i].fontFamily ||
      a[i].bold !== b[i].bold ||
      a[i].italic !== b[i].italic ||
      a[i].underline !== b[i].underline ||
      a[i].strike !== b[i].strike ||
      a[i].fontSize !== b[i].fontSize ||
      a[i].textStyle !== b[i].textStyle
    ) {
      return false;
    }
  }
  return true;
}

function boxesEqual(a: ReadonlyArray<BoardTextBox>, b: ReadonlyArray<BoardTextBox>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ba = a[i];
    const bb = b[i];
    if (
      ba.id !== bb.id ||
      ba.text !== bb.text ||
      ba.x !== bb.x ||
      ba.y !== bb.y ||
      ba.width !== bb.width ||
      ba.height !== bb.height ||
      ba.color !== bb.color ||
      ba.fontFamily !== bb.fontFamily ||
      ba.bold !== bb.bold ||
      ba.italic !== bb.italic ||
      ba.underline !== bb.underline ||
      ba.strike !== bb.strike ||
      ba.textStyle !== bb.textStyle ||
      ba.align !== bb.align ||
      ba.backgroundColor !== bb.backgroundColor ||
      ba.borderStyle !== bb.borderStyle ||
      ba.borderColor !== bb.borderColor ||
      ba.textStrokeColor !== bb.textStrokeColor ||
      ba.fontSize !== bb.fontSize ||
      ba.zIndex !== bb.zIndex ||
      !runsEqual(ba.runs, bb.runs) ||
      !blocksEqual(ba.blocks, bb.blocks)
    ) {
      return false;
    }
  }
  return true;
}

interface TextBoxesStoreState {
  textBoxes: BoardTextBox[];
  past: BoardTextBox[][];
  future: BoardTextBox[][];
  metadataParsedOk: boolean;

  selectedTextBoxId: string | null;
  editingTextBoxId: string | null;
  editingDraftBefore: BoardTextBox[] | null;
  editingDraftSaved: BoardTextBox[] | null;
  editingPastBefore: BoardTextBox[][] | null;
  editingFutureBefore: BoardTextBox[][] | null;
  editingHadMidCommit: boolean;
  editingIsNew: boolean;

  draggingTextBoxId: string | null;
  dragBeforeSnapshot: BoardTextBox[] | null;
  statusMessage: string | null;

  createTextBoxAt: (
    x: number,
    y: number,
    bounds?: BoardBounds
  ) => BoardTextBox | null;
  selectTextBox: (id: string | null) => void;
  startEditing: (id: string) => void;
  updateDraftLive: (id: string, text: string, mode?: 'edit' | 'paste') => void;
  finishEditing: (id: string, finalText?: string) => boolean;
  cancelEditing: (id: string) => void;

  setBoxFontFamily: (id: string, fontFamily: TextBoxFontFamily) => boolean;
  applyFontToRange: (
    id: string,
    start: number,
    end: number,
    fontFamily: TextBoxFontFamily
  ) => boolean;
  setBoxColor: (id: string, color: string) => boolean;
  applyColorToRange: (
    id: string,
    start: number,
    end: number,
    color: string
  ) => boolean;
  setBoxFontSize: (id: string, fontSize: number) => boolean;
  applyFontSizeToRange: (
    id: string,
    start: number,
    end: number,
    fontSize: number
  ) => boolean;
  setBoxBold: (id: string, bold: boolean) => boolean;
  applyBoldToRange: (
    id: string,
    start: number,
    end: number,
    bold: boolean
  ) => boolean;
  setBoxItalic: (id: string, italic: boolean) => boolean;
  applyItalicToRange: (
    id: string,
    start: number,
    end: number,
    italic: boolean
  ) => boolean;
  setBoxUnderline: (id: string, underline: boolean) => boolean;
  applyUnderlineToRange: (
    id: string,
    start: number,
    end: number,
    underline: boolean
  ) => boolean;
  setBoxStrike: (id: string, strike: boolean) => boolean;
  applyStrikeToRange: (
    id: string,
    start: number,
    end: number,
    strike: boolean
  ) => boolean;
  toggleLineListType: (
    id: string,
    lineIndices: number[],
    targetType: Exclude<TextBoxBlockType, 'text'>
  ) => boolean;
  toggleCheckbox: (id: string, lineIndex: number) => boolean;
  uncheckAllCheckboxes: (id: string) => boolean;
  clearCompletedCheckboxes: (id: string) => boolean;
  applyBlockEdit: (
    id: string,
    nextText: string,
    nextBlocks: TextBoxBlock[],
    nextRuns: TextBoxFormatRun[]
  ) => boolean;
  setBoxTextStyle: (id: string, textStyle: TextBoxTextStyle) => boolean;
  applyTextStyleToRange: (
    id: string,
    start: number,
    end: number,
    textStyle: TextBoxTextStyle
  ) => boolean;
  setBoxAlign: (id: string, align: TextBoxAlign) => boolean;
  setBoxBackgroundColor: (id: string, color: string | null) => boolean;
  setBoxBorderStyle: (id: string, borderStyle: TextBoxBorderStyle) => boolean;
  setBoxBorderColor: (id: string, borderColor: string) => boolean;
  setBoxTextStrokeColor: (id: string, color: string | null) => boolean;
  clearFormatting: (id: string, range?: { start: number; end: number }) => boolean;

  startDrag: (id: string) => void;
  moveTextBoxTo: (id: string, x: number, y: number, bounds?: BoardBounds) => void;
  endDrag: () => void;

  refreshBoxMetrics: (id: string) => void;
  deleteTextBox: (id: string) => boolean;
  undo: () => boolean;
  redo: () => boolean;
  clearStatusMessage: () => void;
  renormalizeZIndices: (map: Map<string, number>) => boolean;
  applyTextBoxesBatch: (
    textBoxes: ReadonlyArray<BoardTextBox>,
    options?: { persist?: boolean }
  ) => boolean;
  hydrateFromStorage: () => void;
}

const initialLoad = loadTextBoxesFromStorage();

function commitBoxUpdateWithHistory(
  get: () => TextBoxesStoreState,
  set: (partial: Partial<TextBoxesStoreState>) => void,
  id: string,
  transform: (box: BoardTextBox) => BoardTextBox
): boolean {
  const s = get();
  const idx = s.textBoxes.findIndex((b) => b.id === id);
  if (idx === -1) return false;

  const prevSnapshot = cloneBoxes(s.textBoxes);
  const target = s.textBoxes[idx];
  const updated = transform(target);
  const dims = computeBoxSize(updated);
  const sized: BoardTextBox = {
    ...updated,
    width: dims.width,
    height: dims.height,
  };

  const nextBoxes = s.textBoxes.slice();
  nextBoxes[idx] = sized;

  if (boxesEqual(prevSnapshot, nextBoxes)) return false;

  const isEditingThisBox = s.editingTextBoxId === id;
  const undoBaseline =
    isEditingThisBox && !s.editingHadMidCommit && s.editingDraftBefore
      ? cloneBoxes(s.editingDraftBefore)
      : prevSnapshot;
  const nextPast = [...s.past, undoBaseline].slice(-MAX_TEXTBOX_HISTORY);
  // Persist non-empty boxes; keep empty editing draft out of storage until committed
  const toPersist = nextBoxes.filter((b) => b.text.trim().length > 0);
  const saved = saveTextBoxesToStorage(toPersist);

  set({
    textBoxes: nextBoxes,
    past: nextPast,
    future: [],
    editingDraftSaved: isEditingThisBox ? cloneBoxes(nextBoxes) : s.editingDraftSaved,
    editingHadMidCommit: isEditingThisBox ? true : s.editingHadMidCommit,
    statusMessage: saved
      ? null
      : 'Could not save text box: browser storage is full.',
  });
  emitConnectorObjectChanged('textbox', id);
  return true;
}

export const useTextBoxesStore = create<TextBoxesStoreState>((set, get) => ({
  textBoxes: initialLoad.textBoxes,
  past: [],
  future: [],
  metadataParsedOk: initialLoad.parsedOk,

  selectedTextBoxId: null,
  editingTextBoxId: null,
  editingDraftBefore: null,
  editingDraftSaved: null,
  editingPastBefore: null,
  editingFutureBefore: null,
  editingHadMidCommit: false,
  editingIsNew: false,

  draggingTextBoxId: null,
  dragBeforeSnapshot: null,
  statusMessage: null,

  createTextBoxAt: (x, y, bounds = DEFAULT_BOUNDS) => {
    const s = get();
    if (s.editingTextBoxId !== null) {
      s.finishEditing(s.editingTextBoxId);
    }

    const latest = get();
    if (latest.textBoxes.length >= MAX_TEXTBOXES) {
      set({ statusMessage: `Text box limit reached (${MAX_TEXTBOXES}).` });
      return null;
    }

    const initialDims = estimateTextBoxWorldSize(
      '',
      TEXTBOX_DEFAULT_FONT_SIZE,
      [],
      TEXTBOX_DEFAULT_COLOR,
      DEFAULT_TEXTBOX_FONT_FAMILY
    );
    const pos = clampTextBoxToBoard(x, y, initialDims.width, initialDims.height, bounds);

    const created: BoardTextBox = {
      id: createTextBoxId(),
      text: '',
      x: pos.x,
      y: pos.y,
      width: initialDims.width,
      height: initialDims.height,
      color: TEXTBOX_DEFAULT_COLOR,
      fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      blocks: normalizeTextBoxBlocks([], ''),
      textStyle: DEFAULT_TEXTBOX_TEXT_STYLE,
      align: DEFAULT_TEXTBOX_ALIGN,
      backgroundColor: null,
      borderStyle: DEFAULT_TEXTBOX_BORDER_STYLE,
      borderColor: TEXTBOX_DEFAULT_BORDER_COLOR,
      textStrokeColor: null,
      runs: [],
      fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
      zIndex: allocateTopLayerZ(latest.textBoxes),
      createdAt: Date.now(),
    };

    const beforeSnapshot = cloneBoxes(latest.textBoxes);
    set({
      textBoxes: [...latest.textBoxes, created],
      selectedTextBoxId: created.id,
      editingTextBoxId: created.id,
      editingDraftBefore: beforeSnapshot,
      editingDraftSaved: cloneBoxes(beforeSnapshot),
      editingPastBefore: latest.past.map(cloneBoxes),
      editingFutureBefore: latest.future.map(cloneBoxes),
      editingHadMidCommit: false,
      editingIsNew: true,
      statusMessage: null,
    });

    return created;
  },

  selectTextBox: (id) => {
    set({ selectedTextBoxId: id });
  },

  startEditing: (id) => {
    const s = get();
    if (s.editingTextBoxId === id) return;
    if (s.editingTextBoxId !== null) {
      s.finishEditing(s.editingTextBoxId);
    }
    const latest = get();
    const target = latest.textBoxes.find((b) => b.id === id);
    if (!target) return;

    const beforeSnapshot = cloneBoxes(latest.textBoxes);
    let bumped = latest.textBoxes;
    if (RAISE_ON_INTERACT) {
      const nextTop = allocateTopLayerZ(latest.textBoxes);
      bumped = latest.textBoxes.map((b) =>
        b.id === id ? { ...b, zIndex: nextTop } : b
      );
    }

    set({
      textBoxes: bumped,
      selectedTextBoxId: id,
      editingTextBoxId: id,
      editingDraftBefore: beforeSnapshot,
      editingDraftSaved: cloneBoxes(bumped),
      editingPastBefore: latest.past.map(cloneBoxes),
      editingFutureBefore: latest.future.map(cloneBoxes),
      editingHadMidCommit: false,
      editingIsNew: false,
    });
  },

  updateDraftLive: (id, text, mode = 'edit') => {
    const cleaned = clampTextBoxText(text);
    set((s) => ({
      textBoxes: s.textBoxes.map((box) => {
        if (box.id !== id) return box;
        const nextRuns = alignTextBoxRunsToTextEdit(
          box.text,
          cleaned,
          box.runs,
          box.color,
          box.fontFamily,
          box.bold,
          box.italic,
          box.underline,
          box.fontSize,
          box.textStyle,
          box.strike
        );
        const nextBlocks = alignTextBoxBlocksToTextEdit(
          box.text,
          cleaned,
          box.blocks,
          mode
        );
        const nextBox: BoardTextBox = {
          ...box,
          text: cleaned,
          runs: nextRuns,
          blocks: nextBlocks,
        };
        const dims = computeBoxSize(nextBox);
        return {
          ...nextBox,
          width: dims.width,
          height: dims.height,
        };
      }),
    }));
    emitConnectorObjectChanged('textbox', id);
  },

  finishEditing: (id, finalText) => {
    const s = get();
    const box = s.textBoxes.find((b) => b.id === id);
    if (!box) {
      if (s.editingTextBoxId === id) {
        set({
          editingTextBoxId: null,
          editingDraftBefore: null,
          editingDraftSaved: null,
          editingPastBefore: null,
          editingFutureBefore: null,
          editingHadMidCommit: false,
          editingIsNew: false,
        });
      }
      return false;
    }

    const raw = finalText !== undefined ? finalText : box.text;
    const cleaned = clampTextBoxText(raw);
    const snapshotBefore = s.editingDraftBefore;
    const lastCommitted = s.editingDraftSaved ?? snapshotBefore;

    if (cleaned.trim().length === 0) {
      const filtered = s.textBoxes.filter((b) => b.id !== id);
      if (s.editingIsNew) {
        const persistedOnly = (snapshotBefore ?? filtered).filter(
          (b) => b.text.trim().length > 0
        );
        const saved = s.editingHadMidCommit
          ? saveTextBoxesToStorage(persistedOnly)
          : true;
        set({
          textBoxes: persistedOnly,
          past: s.editingHadMidCommit ? s.editingPastBefore ?? s.past : s.past,
          future: s.editingHadMidCommit ? s.editingFutureBefore ?? s.future : s.future,
          selectedTextBoxId: null,
          editingTextBoxId: null,
          editingDraftBefore: null,
          editingDraftSaved: null,
          editingPastBefore: null,
          editingFutureBefore: null,
          editingHadMidCommit: false,
          editingIsNew: false,
          ...(s.editingHadMidCommit
            ? {
                statusMessage: saved
                  ? null
                  : 'Could not save text box: browser storage is full.',
              }
            : {}),
        });
        if (s.editingHadMidCommit) {
          emitConnectorObjectDeleted('textbox', id);
        }
        return false;
      }

      const persisted = filtered.filter((b) => b.text.trim().length > 0);
      const nextPast = lastCommitted
        ? [...s.past, lastCommitted].slice(-MAX_TEXTBOX_HISTORY)
        : s.past;
      const saved = saveTextBoxesToStorage(persisted);
      set({
        textBoxes: persisted,
        past: nextPast,
        future: [],
        selectedTextBoxId: null,
        editingTextBoxId: null,
        editingDraftBefore: null,
        editingDraftSaved: null,
        editingPastBefore: null,
        editingFutureBefore: null,
        editingHadMidCommit: false,
        editingIsNew: false,
        statusMessage: saved
          ? null
          : 'Could not save text box: browser storage is full.',
      });
      emitConnectorObjectDeleted('textbox', id);
      return true;
    }

    const alignedRuns = alignTextBoxRunsToTextEdit(
      box.text,
      cleaned,
      box.runs,
      box.color,
      box.fontFamily,
      box.bold,
      box.italic,
      box.underline,
      box.fontSize,
      box.textStyle,
      box.strike
    );
    const alignedBlocks = alignTextBoxBlocksToTextEdit(
      box.text,
      cleaned,
      box.blocks,
      'edit'
    );
    const dims = computeBoxSize({
      text: cleaned,
      fontSize: box.fontSize,
      runs: alignedRuns,
      color: box.color,
      fontFamily: box.fontFamily,
      bold: box.bold,
      italic: box.italic,
      underline: box.underline,
      strike: box.strike,
      blocks: alignedBlocks,
      textStyle: box.textStyle,
      backgroundColor: box.backgroundColor,
      borderStyle: box.borderStyle,
    });
    const nextBoxes = s.textBoxes.map((b) =>
      b.id === id
        ? {
            ...b,
            text: cleaned,
            runs: alignedRuns,
            blocks: alignedBlocks,
            width: dims.width,
            height: dims.height,
          }
        : b
    );

    const changed = lastCommitted ? !boxesEqual(lastCommitted, nextBoxes) : true;
    const nextPast =
      changed && lastCommitted
        ? [...s.past, lastCommitted].slice(-MAX_TEXTBOX_HISTORY)
        : s.past;
    const nextFuture = changed ? [] : s.future;
    const saved = changed
      ? saveTextBoxesToStorage(nextBoxes.filter((b) => b.text.trim().length > 0))
      : true;

    set({
      textBoxes: nextBoxes,
      past: nextPast,
      future: nextFuture,
      selectedTextBoxId: null,
      editingTextBoxId: null,
      editingDraftBefore: null,
      editingDraftSaved: null,
      editingPastBefore: null,
      editingFutureBefore: null,
      editingHadMidCommit: false,
      editingIsNew: false,
      ...(changed
        ? {
            statusMessage: saved
              ? null
              : 'Could not save text box: browser storage is full.',
          }
        : {}),
    });
    emitConnectorObjectChanged('textbox', id);
    return true;
  },

  cancelEditing: (id) => {
    const s = get();
    if (s.editingTextBoxId !== id) return;
    if (s.editingIsNew) {
      const cleanedPrev = (s.editingDraftBefore ?? s.textBoxes.filter((b) => b.id !== id)).filter(
        (b) => b.text.trim().length > 0
      );
      const saved = s.editingHadMidCommit
        ? saveTextBoxesToStorage(cleanedPrev)
        : true;
      set({
        textBoxes: cleanedPrev,
        past: s.editingHadMidCommit ? s.editingPastBefore ?? s.past : s.past,
        future: s.editingHadMidCommit ? s.editingFutureBefore ?? s.future : s.future,
        selectedTextBoxId: null,
        editingTextBoxId: null,
        editingDraftBefore: null,
        editingDraftSaved: null,
        editingPastBefore: null,
        editingFutureBefore: null,
        editingHadMidCommit: false,
        editingIsNew: false,
        ...(s.editingHadMidCommit
          ? {
              statusMessage: saved
                ? null
                : 'Could not save text box: browser storage is full.',
            }
          : {}),
      });
      emitConnectorObjectDeleted('textbox', id);
      return;
    }
    const restored = s.editingDraftBefore ?? s.textBoxes;
    const saved = s.editingHadMidCommit
      ? saveTextBoxesToStorage(restored.filter((b) => b.text.trim().length > 0))
      : true;
    set({
      textBoxes: restored,
      past: s.editingHadMidCommit ? s.editingPastBefore ?? s.past : s.past,
      future: s.editingHadMidCommit ? s.editingFutureBefore ?? s.future : s.future,
      selectedTextBoxId: restored.some((b) => b.id === id) ? id : null,
      editingTextBoxId: null,
      editingDraftBefore: null,
      editingDraftSaved: null,
      editingPastBefore: null,
      editingFutureBefore: null,
      editingHadMidCommit: false,
      editingIsNew: false,
      ...(s.editingHadMidCommit
        ? {
            statusMessage: saved
              ? null
              : 'Could not save text box: browser storage is full.',
          }
        : {}),
    });
    emitConnectorObjectChanged('textbox', id);
  },

  setBoxFontFamily: (id, fontFamily) => {
    if (!isValidTextBoxFontFamily(fontFamily)) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(({ fontFamily: _omit, ...rest }) => rest),
        box.text.length,
        box.color,
        fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      );
      return {
        ...box,
        fontFamily,
        runs: strippedRuns,
      };
    });
  },

  applyFontToRange: (id, start, end, fontFamily) => {
    if (!isValidTextBoxFontFamily(fontFamily)) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxFontToRange(
        box.runs,
        start,
        end,
        fontFamily,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  setBoxColor: (id, color) => {
    const norm = normalizeHexColor(color);
    if (!norm) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(({ color: _omit, ...rest }) => rest),
        box.text.length,
        norm,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      );
      return {
        ...box,
        color: norm,
        runs: strippedRuns,
      };
    });
  },

  applyColorToRange: (id, start, end, color) => {
    const norm = normalizeHexColor(color);
    if (!norm) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxColorToRange(
        box.runs,
        start,
        end,
        norm,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  setBoxFontSize: (id, fontSize) => {
    if (!Number.isFinite(fontSize)) return false;
    const clamped = clampWorldFontSize(fontSize);
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(({ fontSize: _omit, ...rest }) => rest),
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        clamped,
        box.textStyle,
        box.strike
      );
      return {
        ...box,
        fontSize: clamped,
        runs: strippedRuns,
      };
    });
  },

  applyFontSizeToRange: (id, start, end, fontSize) => {
    if (!Number.isFinite(fontSize)) return false;
    const clamped = clampWorldFontSize(fontSize);
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxFontSizeToRange(
        box.runs,
        start,
        end,
        clamped,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  setBoxBold: (id, bold) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(({ bold: _omit, ...rest }) => rest),
        box.text.length,
        box.color,
        box.fontFamily,
        bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      );
      return {
        ...box,
        bold,
        runs: strippedRuns,
      };
    });
  },

  applyBoldToRange: (id, start, end, bold) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxBoldToRange(
        box.runs,
        start,
        end,
        bold,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  setBoxItalic: (id, italic) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(({ italic: _omit, ...rest }) => rest),
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      );
      return {
        ...box,
        italic,
        runs: strippedRuns,
      };
    });
  },

  applyItalicToRange: (id, start, end, italic) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxItalicToRange(
        box.runs,
        start,
        end,
        italic,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  setBoxUnderline: (id, underline) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(({ underline: _omit, ...rest }) => rest),
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        underline,
        box.fontSize,
        box.textStyle,
        box.strike
      );
      return {
        ...box,
        underline,
        runs: strippedRuns,
      };
    });
  },

  applyUnderlineToRange: (id, start, end, underline) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxUnderlineToRange(
        box.runs,
        start,
        end,
        underline,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  setBoxStrike: (id, strike) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(({ strike: _omit, ...rest }) => rest),
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        strike
      );
      return {
        ...box,
        strike,
        runs: strippedRuns,
      };
    });
  },

  applyStrikeToRange: (id, start, end, strike) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxStrikeToRange(
        box.runs,
        start,
        end,
        strike,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  toggleLineListType: (id, lineIndices, targetType) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const normalized = normalizeTextBoxBlocks(box.blocks, box.text);
      const nextBlocks = toggleTextBoxLinesBlockType(normalized, lineIndices, targetType);
      return {
        ...box,
        blocks: nextBlocks,
      };
    });
  },

  toggleCheckbox: (id, lineIndex) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const normalized = normalizeTextBoxBlocks(box.blocks, box.text);
      const nextBlocks = toggleTextBoxBlockCheckAt(normalized, lineIndex);
      return {
        ...box,
        blocks: nextBlocks,
      };
    });
  },

  uncheckAllCheckboxes: (id) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const normalized = normalizeTextBoxBlocks(box.blocks, box.text);
      const nextBlocks = uncheckAllTextBoxBlocks(normalized);
      return {
        ...box,
        blocks: nextBlocks,
      };
    });
  },

  clearCompletedCheckboxes: (id) => {
    const s = get();
    const target = s.textBoxes.find((b) => b.id === id);
    if (!target) return false;

    const result = deleteCompletedTextBoxChecks(target.text, target.blocks, target.runs, {
      color: target.color,
      fontFamily: target.fontFamily,
      bold: target.bold,
      italic: target.italic,
      underline: target.underline,
      strike: target.strike,
      fontSize: target.fontSize,
      textStyle: target.textStyle,
    });

    if (
      result.text === target.text &&
      blocksEqual(result.blocks, target.blocks) &&
      runsEqual(result.runs, target.runs)
    ) {
      return false;
    }

    if (result.text.trim().length === 0) {
      const prevSnapshot = cloneBoxes(s.textBoxes);
      const nextBoxes = s.textBoxes.filter((b) => b.id !== id);
      const nextPast = [...s.past, prevSnapshot].slice(-MAX_TEXTBOX_HISTORY);
      const toPersist = nextBoxes.filter((b) => b.text.trim().length > 0);
      const saved = saveTextBoxesToStorage(toPersist);
      const wasEditing = s.editingTextBoxId === id;
      set({
        textBoxes: nextBoxes,
        past: nextPast,
        future: [],
        selectedTextBoxId: s.selectedTextBoxId === id ? null : s.selectedTextBoxId,
        editingTextBoxId: wasEditing ? null : s.editingTextBoxId,
        editingDraftBefore: wasEditing ? null : s.editingDraftBefore,
        editingDraftSaved: wasEditing ? null : s.editingDraftSaved,
        editingPastBefore: wasEditing ? null : s.editingPastBefore,
        editingFutureBefore: wasEditing ? null : s.editingFutureBefore,
        editingHadMidCommit: wasEditing ? false : s.editingHadMidCommit,
        editingIsNew: wasEditing ? false : s.editingIsNew,
        statusMessage: saved
          ? 'Cleared completed items; empty text box removed.'
          : 'Could not save text box: browser storage is full.',
      });
      emitConnectorObjectDeleted('textbox', id);
      return true;
    }

    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      text: result.text,
      blocks: result.blocks,
      runs: result.runs,
    }));
  },

  applyBlockEdit: (id, nextText, nextBlocks, nextRuns) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const cleaned = clampTextBoxText(nextText);
      const blocks = normalizeTextBoxBlocks(nextBlocks, cleaned);
      const runs = normalizeTextBoxRuns(
        nextRuns,
        cleaned.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      );
      return {
        ...box,
        text: cleaned,
        blocks,
        runs,
      };
    });
  },

  setBoxTextStyle: (id, textStyle) => {
    if (!isValidTextBoxTextStyle(textStyle)) return false;
    const preset = getTextBoxStyleOption(textStyle);
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      const strippedRuns = normalizeTextBoxRuns(
        box.runs.map(
          ({ textStyle: _s, fontSize: _fs, bold: _b, italic: _i, ...rest }) => rest
        ),
        box.text.length,
        box.color,
        box.fontFamily,
        preset.bold,
        preset.italic,
        box.underline,
        preset.fontSize,
        preset.id,
        box.strike
      );
      return {
        ...box,
        textStyle: preset.id,
        fontSize: preset.fontSize,
        bold: preset.bold,
        italic: preset.italic,
        runs: strippedRuns,
      };
    });
  },

  applyTextStyleToRange: (id, start, end, textStyle) => {
    if (!isValidTextBoxTextStyle(textStyle)) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      runs: applyTextBoxTextStyleToRange(
        box.runs,
        start,
        end,
        textStyle,
        box.text.length,
        box.color,
        box.fontFamily,
        box.bold,
        box.italic,
        box.underline,
        box.fontSize,
        box.textStyle,
        box.strike
      ),
    }));
  },

  setBoxAlign: (id, align) => {
    if (!isValidTextBoxAlign(align)) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      align,
    }));
  },

  setBoxBackgroundColor: (id, color) => {
    const norm = color === null ? null : normalizeHexColor(color);
    if (color !== null && !norm) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      backgroundColor: norm,
    }));
  },

  setBoxBorderStyle: (id, borderStyle) => {
    if (!isValidTextBoxBorderStyle(borderStyle)) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      borderStyle,
    }));
  },

  setBoxBorderColor: (id, borderColor) => {
    const norm = normalizeHexColor(borderColor);
    if (!norm) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      borderColor: norm,
      borderStyle: box.borderStyle === 'none' ? 'solid' : box.borderStyle,
    }));
  },

  setBoxTextStrokeColor: (id, color) => {
    const norm = color === null ? null : normalizeHexColor(color);
    if (color !== null && !norm) return false;
    return commitBoxUpdateWithHistory(get, set, id, (box) => ({
      ...box,
      textStrokeColor: norm,
    }));
  },

  clearFormatting: (id, range) => {
    return commitBoxUpdateWithHistory(get, set, id, (box) => {
      if (range && range.end > range.start) {
        return {
          ...box,
          runs: clearTextBoxFormattingInRange(
            box.runs,
            range.start,
            range.end,
            box.text.length,
            box.color,
            box.fontFamily,
            box.bold,
            box.italic,
            box.underline,
            box.fontSize,
            box.textStyle,
            box.strike
          ),
        };
      }
      return {
        ...box,
        color: TEXTBOX_DEFAULT_COLOR,
        fontFamily: DEFAULT_TEXTBOX_FONT_FAMILY,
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
        fontSize: TEXTBOX_DEFAULT_FONT_SIZE,
        runs: [],
      };
    });
  },

  startDrag: (id) => {
    const s = get();
    const target = s.textBoxes.find((b) => b.id === id);
    if (!target) return;
    const snapshot = cloneBoxes(s.textBoxes);
    let next = s.textBoxes;
    if (RAISE_ON_INTERACT) {
      const nextTop = allocateTopLayerZ(s.textBoxes);
      next = s.textBoxes.map((b) => (b.id === id ? { ...b, zIndex: nextTop } : b));
    }
    set({
      textBoxes: next,
      selectedTextBoxId: id,
      draggingTextBoxId: id,
      dragBeforeSnapshot: snapshot,
    });
  },

  moveTextBoxTo: (id, x, y, bounds = DEFAULT_BOUNDS) => {
    set((s) => ({
      textBoxes: s.textBoxes.map((b) => {
        if (b.id !== id) return b;
        const clamped = clampTextBoxToBoard(x, y, b.width, b.height, bounds);
        return { ...b, x: clamped.x, y: clamped.y };
      }),
    }));
    emitConnectorObjectChanged('textbox', id);
  },

  endDrag: () => {
    const s = get();
    if (!s.draggingTextBoxId) return;
    const draggingId = s.draggingTextBoxId;
    const snapshot = s.dragBeforeSnapshot;
    const changed = snapshot ? !boxesEqual(snapshot, s.textBoxes) : false;
    if (changed && snapshot) {
      const nextPast = [...s.past, snapshot].slice(-MAX_TEXTBOX_HISTORY);
      const saved = saveTextBoxesToStorage(
        s.textBoxes.filter((b) => b.text.trim().length > 0)
      );
      set({
        past: nextPast,
        future: [],
        draggingTextBoxId: null,
        dragBeforeSnapshot: null,
        statusMessage: saved
          ? null
          : 'Could not save text box: browser storage is full.',
      });
    } else {
      set({
        textBoxes: snapshot ?? s.textBoxes,
        draggingTextBoxId: null,
        dragBeforeSnapshot: null,
      });
      emitConnectorObjectChanged('textbox', draggingId);
    }
  },

  refreshBoxMetrics: (id) => {
    const s = get();
    const idx = s.textBoxes.findIndex((b) => b.id === id);
    if (idx === -1) return;
    const box = s.textBoxes[idx];
    const dims = computeBoxSize(box);
    if (dims.width === box.width && dims.height === box.height) return;
    const nextBoxes = s.textBoxes.slice();
    nextBoxes[idx] = { ...box, width: dims.width, height: dims.height };
    set({ textBoxes: nextBoxes });
    emitConnectorObjectChanged('textbox', id);
  },

  deleteTextBox: (id) => {
    const s = get();
    if (!s.textBoxes.some((b) => b.id === id)) return false;
    const prevSnapshot = cloneBoxes(s.textBoxes);
    const nextBoxes = s.textBoxes.filter((b) => b.id !== id);
    const nextPast = [...s.past, prevSnapshot].slice(-MAX_TEXTBOX_HISTORY);
    const saved = saveTextBoxesToStorage(
      nextBoxes.filter((b) => b.text.trim().length > 0)
    );
    const wasEditing = s.editingTextBoxId === id;
    set({
      textBoxes: nextBoxes,
      past: nextPast,
      future: [],
      selectedTextBoxId: s.selectedTextBoxId === id ? null : s.selectedTextBoxId,
      editingTextBoxId: wasEditing ? null : s.editingTextBoxId,
      editingDraftBefore: wasEditing ? null : s.editingDraftBefore,
      editingDraftSaved: wasEditing ? null : s.editingDraftSaved,
      editingPastBefore: wasEditing ? null : s.editingPastBefore,
      editingFutureBefore: wasEditing ? null : s.editingFutureBefore,
      editingHadMidCommit: wasEditing ? false : s.editingHadMidCommit,
      editingIsNew: wasEditing ? false : s.editingIsNew,
      statusMessage: saved
        ? null
        : 'Could not save text box: browser storage is full.',
    });
    emitConnectorObjectDeleted('textbox', id);
    return true;
  },

  undo: () => {
    const s = get();
    if (s.past.length === 0) return false;
    const prev = s.past[s.past.length - 1];
    const nextPast = s.past.slice(0, -1);
    const currentSnapshot = cloneBoxes(s.textBoxes);
    const nextFuture = [currentSnapshot, ...s.future].slice(0, MAX_TEXTBOX_HISTORY);
    const toPersist = prev.filter((b) => b.text.trim().length > 0);
    const saved = saveTextBoxesToStorage(toPersist);
    const idSet = new Set(prev.map((b) => b.id));
    const keepEditing = Boolean(s.editingTextBoxId && idSet.has(s.editingTextBoxId));
    set({
      textBoxes: cloneBoxes(prev),
      past: nextPast,
      future: nextFuture,
      selectedTextBoxId:
        s.selectedTextBoxId && idSet.has(s.selectedTextBoxId)
          ? s.selectedTextBoxId
          : null,
      editingTextBoxId: keepEditing ? s.editingTextBoxId : null,
      editingDraftBefore: keepEditing ? s.editingDraftBefore : null,
      editingDraftSaved: keepEditing ? cloneBoxes(prev) : null,
      editingPastBefore: keepEditing ? s.editingPastBefore : null,
      editingFutureBefore: keepEditing ? s.editingFutureBefore : null,
      editingHadMidCommit: keepEditing ? s.editingHadMidCommit : false,
      editingIsNew: keepEditing ? s.editingIsNew : false,
      statusMessage: saved
        ? null
        : 'Could not save text box: browser storage is full.',
    });
    emitConnectorSnapshotDiff('textbox', currentSnapshot, prev);
    return true;
  },

  redo: () => {
    const s = get();
    if (s.future.length === 0) return false;
    const next = s.future[0];
    const nextFuture = s.future.slice(1);
    const currentSnapshot = cloneBoxes(s.textBoxes);
    const nextPast = [...s.past, currentSnapshot].slice(-MAX_TEXTBOX_HISTORY);
    const toPersist = next.filter((b) => b.text.trim().length > 0);
    const saved = saveTextBoxesToStorage(toPersist);
    const idSet = new Set(next.map((b) => b.id));
    const keepEditing = Boolean(s.editingTextBoxId && idSet.has(s.editingTextBoxId));
    set({
      textBoxes: cloneBoxes(next),
      past: nextPast,
      future: nextFuture,
      selectedTextBoxId:
        s.selectedTextBoxId && idSet.has(s.selectedTextBoxId)
          ? s.selectedTextBoxId
          : null,
      editingTextBoxId: keepEditing ? s.editingTextBoxId : null,
      editingDraftBefore: keepEditing ? s.editingDraftBefore : null,
      editingDraftSaved: keepEditing ? cloneBoxes(next) : null,
      editingPastBefore: keepEditing ? s.editingPastBefore : null,
      editingFutureBefore: keepEditing ? s.editingFutureBefore : null,
      editingHadMidCommit: keepEditing ? s.editingHadMidCommit : false,
      editingIsNew: keepEditing ? s.editingIsNew : false,
      statusMessage: saved
        ? null
        : 'Could not save text box: browser storage is full.',
    });
    emitConnectorSnapshotDiff('textbox', currentSnapshot, next);
    return true;
  },

  clearStatusMessage: () => set({ statusMessage: null }),

  renormalizeZIndices: (map) => {
    const { textBoxes } = get();
    let changed = false;
    const nextBoxes = textBoxes.map((b) => {
      const nextZ = map.get(b.id);
      if (nextZ !== undefined && nextZ !== b.zIndex) {
        changed = true;
        return { ...b, zIndex: nextZ };
      }
      return b;
    });
    if (changed) {
      const toPersist = nextBoxes.filter((b) => b.text.trim().length > 0);
      const saved = saveTextBoxesToStorage(toPersist);
      if (!saved) return false;
      set({ textBoxes: nextBoxes });
    }
    return true;
  },

  applyTextBoxesBatch: (textBoxes, options) => {
    const nextBoxes = cloneBoxes(textBoxes);
    if (options?.persist !== false) {
      const toPersist = nextBoxes.filter((b) => b.text.trim().length > 0);
      if (!saveTextBoxesToStorage(toPersist)) return false;
    }
    set({ textBoxes: nextBoxes });
    return true;
  },

  hydrateFromStorage: () => {
    const loaded = loadTextBoxesFromStorage();
    set({
      textBoxes: loaded.textBoxes,
      past: [],
      future: [],
      metadataParsedOk: loaded.parsedOk,
      selectedTextBoxId: null,
      editingTextBoxId: null,
      editingDraftBefore: null,
      editingDraftSaved: null,
      editingPastBefore: null,
      editingFutureBefore: null,
      editingHadMidCommit: false,
      editingIsNew: false,
      draggingTextBoxId: null,
      dragBeforeSnapshot: null,
      statusMessage: null,
    });
  },
}));

registerLayerStoreAdapter({
  kind: 'textbox',
  getItems: () => useTextBoxesStore.getState().textBoxes,
  applyZMap: (map) => useTextBoxesStore.getState().renormalizeZIndices(map),
  getSelectedId: () => useTextBoxesStore.getState().selectedTextBoxId,
  selectItem: (id) => useTextBoxesStore.getState().selectTextBox(id),
});
