import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import type { DocumentFile, PinnedDocument } from '../types/document';
import { NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import type { PinnedPhoto } from '../types/photo';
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
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { getRegisteredLayerOrderedList } from './layerOrder';
import {
  LAYER_PANEL_OVERSCAN,
  LAYER_PANEL_ROW_HEIGHT,
  LAYER_PANEL_WINDOW_THRESHOLD,
  buildLayersPanelRows,
  computeLayerListWindow,
  computePanelDropMoveOp,
} from './layersPanelModel';

function installMockStorage() {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  } as Storage;
  vi.stubGlobal('window', { localStorage: storage });
}

function makeNote(id: string, zIndex: number, text: string): StickyNote {
  return {
    id,
    text,
    color: 'yellow',
    x: 0,
    y: 0,
    rotation: 0,
    zIndex,
    createdAt: 10,
    ...NEW_NOTE_FORMAT,
    runs: [],
    blocks: [{ type: 'text', checked: false }],
  };
}

function makePhoto(id: string, zIndex: number, caption: string): PinnedPhoto {
  return {
    id,
    imageId: `img-${id}`,
    caption,
    x: 1,
    y: 1,
    width: 3.2,
    aspect: 4 / 3,
    rotation: 0,
    zIndex,
    createdAt: 20,
  };
}

function makeDoc(id: string, zIndex: number, pages: number[]): PinnedDocument {
  return {
    id,
    documentId: `file-${id}`,
    pages,
    firstPageAspect: 1.4,
    x: -1,
    y: 1,
    width: 3.4,
    rotation: 0,
    zIndex,
    createdAt: 30,
  };
}

function makeTextBox(id: string, zIndex: number, text: string): BoardTextBox {
  return {
    id,
    text,
    x: 0,
    y: -1,
    width: 2.4,
    height: 0.7,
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
    createdAt: 40,
  };
}

describe('layersPanelModel & Stage B Layers Panel state', () => {
  beforeEach(() => {
    installMockStorage();
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      isSizePanelOpen: false,
      past: [],
      future: [],
    });
    useLayerHistoryStore.setState({
      past: [],
      future: [],
      isLayersPanelOpen: false,
      hoveredLayerItem: null,
    });
    useNotesStore.setState({ notes: [], selectedNoteId: null });
    usePhotosStore.setState({ photos: [], selectedPhotoId: null });
    useDocumentsStore.setState({ files: [], pinnedDocs: [], selectedDocumentId: null });
    useTextBoxesStore.setState({ textBoxes: [], selectedTextBoxId: null });
  });

  it('builds Front-to-Back rows with readable labels, fallbacks, and subtitles', () => {
    const docFiles: DocumentFile[] = [
      { id: 'file-d1', title: 'Harbor Manifest', pageCount: 8, byteSize: 5000, createdAt: 1 },
    ];
    const rows = buildLayersPanelRows({
      notes: [
        makeNote('n1', 1, ''),
        makeNote('n2', 4, 'Suspect spotted at Pier 14 after midnight'),
      ],
      photos: [makePhoto('p1', 2, 'Dock CCTV')],
      docs: [makeDoc('d1', 3, [1, 3, 5])],
      docFiles,
      textBoxes: [makeTextBox('tb1', 5, 'Timeline\nDetails')],
    });

    // Frontmost item (tb1, z=5) appears first at uiIndex 0; backmost (n1, z=1) last
    expect(rows.map((r) => `${r.kind}:${r.id}:${r.uiIndex}`)).toEqual([
      'textbox:tb1:0',
      'note:n2:1',
      'document:d1:2',
      'photo:p1:3',
      'note:n1:4',
    ]);

    expect(rows[0].label).toBe('Timeline');
    expect(rows[0].subtitle).toBe('Text');
    expect(rows[1].label.endsWith('…')).toBe(true);
    expect(rows[1].label.length).toBeLessThanOrEqual(26);
    expect(rows[2].label).toBe('Harbor Manifest');
    expect(rows[2].subtitle).toBe('PDF · 3 pgs');
    expect(rows[3].label).toBe('Dock CCTV');
    expect(rows[4].label).toBe('Sticky note 1');
  });

  it('converts UI drop gaps cleanly into canonical moveToIndex reorder operations', () => {
    expect(computePanelDropMoveOp(1, 0, 0)).toBeNull();
    expect(computePanelDropMoveOp(4, 1, 1)).toBeNull();
    expect(computePanelDropMoveOp(4, 1, 2)).toBeNull();

    // Setup 4 registered items bottom-to-top: n1(1), p1(2), d1(3), tb1(4)
    // In UI Front-to-Back: tb1(0), d1(1), p1(2), n1(3)
    useNotesStore.setState({ notes: [makeNote('n1', 1, 'Note 1')] });
    usePhotosStore.setState({ photos: [makePhoto('p1', 2, 'Photo 1')] });
    useDocumentsStore.setState({ pinnedDocs: [makeDoc('d1', 3, [1])] });
    useTextBoxesStore.setState({ textBoxes: [makeTextBox('tb1', 4, 'Text 1')] });

    // Drag backmost UI row n1 (uiIdx 3) to top gap (gap 0) -> n1 moves to front
    const toFront = computePanelDropMoveOp(4, 3, 0)!;
    expect(toFront).toEqual({ type: 'moveToIndex', targetIndex: 3, destUiIdx: 0 });
    expect(
      useLayerHistoryStore
        .getState()
        .reorderItems([{ kind: 'note', id: 'n1' }], {
          type: 'moveToIndex',
          targetIndex: toFront.targetIndex,
        })
    ).toBe(true);
    expect(getRegisteredLayerOrderedList().map((e) => e.id)).toEqual(['p1', 'd1', 'tb1', 'n1']);

    // Drag frontmost UI row n1 (now uiIdx 0) to gap 3 (between d1 & p1 -> destUiIdx 2)
    const toMid = computePanelDropMoveOp(4, 0, 3)!;
    expect(toMid).toEqual({ type: 'moveToIndex', targetIndex: 1, destUiIdx: 2 });
    expect(
      useLayerHistoryStore
        .getState()
        .reorderItems([{ kind: 'note', id: 'n1' }], {
          type: 'moveToIndex',
          targetIndex: toMid.targetIndex,
        })
    ).toBe(true);
    // Ordered bottom-to-top should now put n1 at index 1: [p1, n1, d1, tb1]
    expect(getRegisteredLayerOrderedList().map((e) => e.id)).toEqual(['p1', 'n1', 'd1', 'tb1']);
  });

  it('activates list windowing only above 150 rows and keeps panel state mutually exclusive with SizePanel', () => {
    const small = computeLayerListWindow(LAYER_PANEL_WINDOW_THRESHOLD, 500, 300);
    expect(small.windowed).toBe(false);
    expect(small.startIndex).toBe(0);
    expect(small.endIndex).toBe(LAYER_PANEL_WINDOW_THRESHOLD);

    const large = computeLayerListWindow(300, 4200, 420);
    expect(large.windowed).toBe(true);
    expect(large.totalHeightPx).toBe(300 * LAYER_PANEL_ROW_HEIGHT);
    expect(large.startIndex).toBe(100 - LAYER_PANEL_OVERSCAN);
    expect(large.endIndex).toBe(110 + LAYER_PANEL_OVERSCAN);
    expect(large.offsetTopPx).toBe(large.startIndex * LAYER_PANEL_ROW_HEIGHT);

    // Opening Layers Panel closes SizePanel, and closing clears hover highlight
    useBoardStore.getState().setSizePanelOpen(true);
    expect(useBoardStore.getState().isSizePanelOpen).toBe(true);

    useLayerHistoryStore.getState().setLayersPanelOpen(true);
    expect(useLayerHistoryStore.getState().isLayersPanelOpen).toBe(true);
    expect(useBoardStore.getState().isSizePanelOpen).toBe(false);

    useLayerHistoryStore.getState().setHoveredLayerItem({ kind: 'note', id: 'n1' });
    expect(useLayerHistoryStore.getState().hoveredLayerItem).toEqual({ kind: 'note', id: 'n1' });

    useLayerHistoryStore.getState().toggleLayersPanel();
    expect(useLayerHistoryStore.getState().isLayersPanelOpen).toBe(false);
    expect(useLayerHistoryStore.getState().hoveredLayerItem).toBeNull();
  });
});
