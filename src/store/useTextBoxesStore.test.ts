import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_BOUNDS, FRAME_OVERLAP } from '../types/board';
import {
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_STORAGE_KEY,
  displaySizeToWorldFontSize,
} from '../types/textBox';
import { canCreateTextBoxOnBoardDoubleClick, isPointInsideVisibleBoardSurface } from '../utils/textBoxBounds';
import { useBoardStore } from './useBoardStore';
import { loadTextBoxesFromStorage, useTextBoxesStore } from './useTextBoxesStore';

function installMockLocalStorage(
  initial: Record<string, string> = {},
  options?: { throwOnSet?: boolean }
) {
  const store: Record<string, string> = { ...initial };
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        if (options?.throwOnSet) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        store[k] = String(v);
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
  };
  return store;
}

describe('useTextBoxesStore — transparent empty-board double-click text boxes', () => {
  beforeEach(() => {
    installMockLocalStorage();
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
      dragStartBounds: null,
      draggingHandle: null,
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

  it('creates text box at clicked world coordinates with #F2F0E6 default and opens inline editor immediately', () => {
    const created = useTextBoxesStore
      .getState()
      .createTextBoxAt(2.75, -1.4, DEFAULT_BOUNDS)!;

    expect(created).not.toBeNull();
    expect(created.x).toBeCloseTo(2.75, 5);
    expect(created.y).toBeCloseTo(-1.4, 5);
    expect(created.color).toBe(TEXTBOX_DEFAULT_COLOR);
    expect(useTextBoxesStore.getState().editingTextBoxId).toBe(created.id);
    expect(useTextBoxesStore.getState().selectedTextBoxId).toBe(created.id);
    expect(useTextBoxesStore.getState().past).toHaveLength(0);
  });

  it('saves multiline text in 1 undo step, persists across reload, and keeps board-size history separate', () => {
    const store = installMockLocalStorage();
    useBoardStore.getState().setDimensions(20, 12);
    expect(useBoardStore.getState().past).toHaveLength(1);

    const created = useTextBoxesStore
      .getState()
      .createTextBoxAt(-3.2, 1.8, DEFAULT_BOUNDS)!;
    useTextBoxesStore.getState().updateDraftLive(created.id, 'Line 1\nLine 2');
    const savedOk = useTextBoxesStore
      .getState()
      .finishEditing(created.id, 'Line 1\nLine 2');

    expect(savedOk).toBe(true);
    expect(useTextBoxesStore.getState().editingTextBoxId).toBeNull();
    expect(useTextBoxesStore.getState().selectedTextBoxId).toBeNull();
    expect(useTextBoxesStore.getState().past).toHaveLength(1);
    expect(useBoardStore.getState().past).toHaveLength(1);

    const savedJson = JSON.parse(store[TEXTBOX_STORAGE_KEY]);
    expect(savedJson).toHaveLength(1);
    expect(savedJson[0].text).toBe('Line 1\nLine 2');
    expect(savedJson[0].color).toBe('#F2F0E6');

    // Simulate page reload
    useTextBoxesStore.setState({ textBoxes: [], past: [], future: [] });
    useTextBoxesStore.getState().hydrateFromStorage();
    const loaded = useTextBoxesStore.getState().textBoxes;
    expect(loaded).toHaveLength(1);
    expect(loaded[0].text).toBe('Line 1\nLine 2');
    expect(loaded[0].x).toBeCloseTo(-3.2, 5);
    expect(loaded[0].y).toBeCloseTo(1.8, 5);
  });

  it('cancels newly created empty boxes on Escape and discards empty whitespace edits cleanly', () => {
    const tb = useTextBoxesStore
      .getState()
      .createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;

    useTextBoxesStore.getState().cancelEditing(tb.id);
    expect(useTextBoxesStore.getState().textBoxes).toHaveLength(0);
    expect(useTextBoxesStore.getState().editingTextBoxId).toBeNull();
    expect(useTextBoxesStore.getState().past).toHaveLength(0);

    // Also test finishing empty/whitespace-only new box never leaves empty box on board
    const tb2 = useTextBoxesStore
      .getState()
      .createTextBoxAt(1, 1, DEFAULT_BOUNDS)!;
    const savedEmpty = useTextBoxesStore.getState().finishEditing(tb2.id, '   \n  ');
    expect(savedEmpty).toBe(false);
    expect(useTextBoxesStore.getState().textBoxes).toHaveLength(0);
    expect(useTextBoxesStore.getState().past).toHaveLength(0);
  });

  it('supports editing, deletion, and independent undo/redo without affecting board resize or coordinates', () => {
    const tb = useTextBoxesStore
      .getState()
      .createTextBoxAt(3.5, -2.0, DEFAULT_BOUNDS)!;
    useTextBoxesStore.getState().finishEditing(tb.id, 'Suspect spotted');

    // Edit existing box
    useTextBoxesStore.getState().startEditing(tb.id);
    useTextBoxesStore.getState().updateDraftLive(tb.id, 'Suspect spotted at dock');
    useTextBoxesStore.getState().finishEditing(tb.id, 'Suspect spotted at dock');
    expect(useTextBoxesStore.getState().past).toHaveLength(2);

    // Resize every board edge — existing text box fixed world coordinates must stay unchanged
    useBoardStore.getState().startDrag('e');
    useBoardStore.getState().updateDragToWorldPoint(14, 0);
    useBoardStore.getState().endDrag();
    useBoardStore.getState().startDrag('w');
    useBoardStore.getState().updateDragToWorldPoint(-12, 0);
    useBoardStore.getState().endDrag();
    useBoardStore.getState().setDimensions(12, 8);

    const afterResize = useTextBoxesStore.getState().textBoxes[0];
    expect(afterResize.x).toBeCloseTo(3.5, 5);
    expect(afterResize.y).toBeCloseTo(-2.0, 5);

    // Undo/redo text box edits independently
    expect(useTextBoxesStore.getState().undo()).toBe(true);
    expect(useTextBoxesStore.getState().textBoxes[0].text).toBe('Suspect spotted');
    expect(useTextBoxesStore.getState().redo()).toBe(true);
    expect(useTextBoxesStore.getState().textBoxes[0].text).toBe(
      'Suspect spotted at dock'
    );

    // Delete + undo restores box
    expect(useTextBoxesStore.getState().deleteTextBox(tb.id)).toBe(true);
    expect(useTextBoxesStore.getState().textBoxes).toHaveLength(0);
    expect(useTextBoxesStore.getState().undo()).toBe(true);
    expect(useTextBoxesStore.getState().textBoxes).toHaveLength(1);
    expect(useBoardStore.getState().past).toHaveLength(3); // unchanged by text box undo
  });

  it('drops corrupt stored entries safely without failing load', () => {
    installMockLocalStorage({
      [TEXTBOX_STORAGE_KEY]: JSON.stringify([
        { id: 'empty', text: '   ', x: 0, y: 0 },
        { id: 'bad-coord', text: 'Hi', x: 'nope', y: 0 },
        { id: 'valid', text: 'Clue A', x: 1.5, y: 2.5 },
      ]),
    });

    const loaded = loadTextBoxesFromStorage();
    expect(loaded.parsedOk).toBe(true);
    expect(loaded.textBoxes).toHaveLength(1);
    expect(loaded.textBoxes[0].text).toBe('Clue A');
  });

  it('guards empty-board double-clicks against non-board hits, edges, viewers, drags, and rope mode', () => {
    const base = {
      deltaPx: 1,
      isPrimaryBoardHit: true,
      x: 0,
      y: 0,
      bounds: DEFAULT_BOUNDS,
      isViewerOpen: false,
      ropeMode: false,
      isDraggingAny: false,
    };

    expect(canCreateTextBoxOnBoardDoubleClick(base)).toBe(true);
    // Rejects note/photo/document/rope/handle/textbox occlusion
    expect(
      canCreateTextBoxOnBoardDoubleClick({ ...base, isPrimaryBoardHit: false })
    ).toBe(false);
    // Rejects frame overlap border and outside board
    expect(
      isPointInsideVisibleBoardSurface(
        DEFAULT_BOUNDS.left + FRAME_OVERLAP * 0.5,
        0,
        DEFAULT_BOUNDS
      )
    ).toBe(false);
    expect(
      canCreateTextBoxOnBoardDoubleClick({
        ...base,
        x: DEFAULT_BOUNDS.right - FRAME_OVERLAP * 0.5,
      })
    ).toBe(false);
    // Rejects viewers, rope mode, drags, and pointer-move double clicks
    expect(
      canCreateTextBoxOnBoardDoubleClick({ ...base, isViewerOpen: true })
    ).toBe(false);
    expect(
      canCreateTextBoxOnBoardDoubleClick({ ...base, ropeMode: true })
    ).toBe(false);
    expect(
      canCreateTextBoxOnBoardDoubleClick({ ...base, isDraggingAny: true })
    ).toBe(false);
    expect(
      canCreateTextBoxOnBoardDoubleClick({ ...base, deltaPx: 12 })
    ).toBe(false);
  });

  it('migrates legacy v1 entries lacking fontFamily and runs without losing text or coordinates', () => {
    installMockLocalStorage({
      [TEXTBOX_STORAGE_KEY]: JSON.stringify([
        {
          id: 'legacy-1',
          text: 'Legacy clue\nline 2',
          x: -3.25,
          y: 1.75,
          width: 2.8,
          height: 0.9,
          color: '#F2F0E6',
          fontSize: 0.3,
          zIndex: 4,
          createdAt: 1700000000000,
        },
      ]),
    });

    const loaded = loadTextBoxesFromStorage();
    expect(loaded.parsedOk).toBe(true);
    expect(loaded.textBoxes).toHaveLength(1);
    expect(loaded.textBoxes[0]).toMatchObject({
      id: 'legacy-1',
      text: 'Legacy clue\nline 2',
      x: -3.25,
      y: 1.75,
      color: '#F2F0E6',
      fontFamily: 'barlow-condensed',
      runs: [],
    });
  });

  it('applies whole-box and range-level font and color formatting, persists across reload, and undoes independently of board history', () => {
    const store = installMockLocalStorage();

    // Seed board-size history to verify isolation
    useBoardStore.getState().setDimensions(20, 12);
    expect(useBoardStore.getState().past).toHaveLength(1);

    const created = useTextBoxesStore
      .getState()
      .createTextBoxAt(1.0, 0.5, DEFAULT_BOUNDS)!;
    const sample = 'Line 1\nSuspect Name';
    useTextBoxesStore.getState().finishEditing(created.id, sample);

    // Whole-box font change
    useTextBoxesStore.getState().setBoxFontFamily(created.id, 'oswald');
    // Partial color + different font on 'Suspect'
    const start = sample.indexOf('Suspect');
    const end = start + 'Suspect'.length;
    useTextBoxesStore.getState().applyColorToRange(created.id, start, end, '#E07A5F');
    useTextBoxesStore.getState().applyFontToRange(created.id, start, end, 'caveat');

    const formatted = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(formatted.fontFamily).toBe('oswald');
    expect(formatted.runs).toEqual([
      { start, end, color: '#E07A5F', fontFamily: 'caveat' },
    ]);

    // Whole-box font switch strips font overrides only while keeping color range intact
    useTextBoxesStore.getState().setBoxFontFamily(created.id, 'ibm-plex-mono');
    const afterWholeFont = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(afterWholeFont.fontFamily).toBe('ibm-plex-mono');
    expect(afterWholeFont.runs).toEqual([{ start, end, color: '#E07A5F' }]);

    // Verify localStorage persistence & reload hydration
    expect(store[TEXTBOX_STORAGE_KEY]).toContain('ibm-plex-mono');
    useTextBoxesStore.setState({ textBoxes: [], past: [], future: [] });
    useTextBoxesStore.getState().hydrateFromStorage();
    const rehydrated = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(rehydrated.fontFamily).toBe('ibm-plex-mono');
    expect(rehydrated.runs).toEqual([{ start, end, color: '#E07A5F' }]);

    // Start editing, apply range font, undo mid-edit -> editor stays open and board history stays untouched
    useTextBoxesStore.getState().startEditing(created.id);
    useTextBoxesStore.getState().applyFontToRange(created.id, 0, 6, 'permanent-marker');
    expect(useTextBoxesStore.getState().editingTextBoxId).toBe(created.id);
    useTextBoxesStore.getState().undo();
    expect(useTextBoxesStore.getState().editingTextBoxId).toBe(created.id);
    expect(useTextBoxesStore.getState().textBoxes.find((b) => b.id === created.id)!.runs).toEqual([
      { start, end, color: '#E07A5F' },
    ]);
    expect(useBoardStore.getState().past).toHaveLength(1);
  });

  it('updates live draft metrics on every keystroke, supports formatting while selected without Edit, and clears formatting cleanly', () => {
    const store = installMockLocalStorage();

    const created = useTextBoxesStore
      .getState()
      .createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
    const initialW = created.width;

    // Live typing updates width & text synchronously before finishEditing
    useTextBoxesStore.getState().updateDraftLive(created.id, 'Real-time line 1\nLine 2');
    const draft = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(draft.text).toBe('Real-time line 1\nLine 2');
    expect(draft.width).toBeGreaterThan(initialW);
    expect(draft.height).toBeGreaterThan(created.height);

    // Formatting during live draft persists even while still editing
    useTextBoxesStore.getState().applyColorToRange(created.id, 0, 9, '#F6D860');
    useTextBoxesStore.getState().finishEditing(created.id);

    // Select without editing and apply whole-box font + custom hex color directly (not hidden behind Edit)
    useTextBoxesStore.getState().selectTextBox(created.id);
    expect(useTextBoxesStore.getState().editingTextBoxId).toBeNull();
    useTextBoxesStore.getState().setBoxFontFamily(created.id, 'permanent-marker');
    useTextBoxesStore.getState().setBoxColor(created.id, '#ABCDEF');

    const selectedUpdated = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(selectedUpdated.fontFamily).toBe('permanent-marker');
    expect(selectedUpdated.color).toBe('#ABCDEF');
    expect(store[TEXTBOX_STORAGE_KEY]).toContain('permanent-marker');
    expect(store[TEXTBOX_STORAGE_KEY]).toContain('#ABCDEF');

    // Clear formatting resets back to defaults
    useTextBoxesStore.getState().clearFormatting(created.id);
    const cleared = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(cleared.fontFamily).toBe('barlow-condensed');
    expect(cleared.color).toBe(TEXTBOX_DEFAULT_COLOR);
    expect(cleared.runs).toEqual([]);

    // Silent metric refresh updates size without polluting undo stack
    const pastLen = useTextBoxesStore.getState().past.length;
    useTextBoxesStore.getState().refreshBoxMetrics(created.id);
    expect(useTextBoxesStore.getState().past).toHaveLength(pastLen);
  });

  it('applies size, bold/italic ranges, align, text outline, background color, and border color with persistence and clearFormatting reset', () => {
    const store = installMockLocalStorage();

    const created = useTextBoxesStore
      .getState()
      .createTextBoxAt(-1.5, 2.0, DEFAULT_BOUNDS)!;
    const text = 'Urgent Lead\nRoom 12';
    useTextBoxesStore.getState().finishEditing(created.id, text);

    // Apply size XL, alignment center, text outline, background fill, border color (auto-enables solid border), and dashed style
    useTextBoxesStore.getState().setBoxFontSize(created.id, 0.58);
    useTextBoxesStore.getState().setBoxAlign(created.id, 'center');
    useTextBoxesStore.getState().setBoxTextStrokeColor(created.id, '#1B1612');
    useTextBoxesStore.getState().setBoxBackgroundColor(created.id, '#D8C49A');
    useTextBoxesStore.getState().setBoxBorderColor(created.id, '#8E2F25');
    useTextBoxesStore.getState().setBoxBorderStyle(created.id, 'dashed');
    useTextBoxesStore.getState().setBoxBold(created.id, true);
    useTextBoxesStore.getState().applyItalicToRange(created.id, 7, 11, true);
    useTextBoxesStore.getState().applyBoldToRange(created.id, 12, 19, false);

    const styled = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(styled.fontSize).toBe(0.58);
    expect(styled.align).toBe('center');
    expect(styled.textStrokeColor).toBe('#1B1612');
    expect(styled.backgroundColor).toBe('#D8C49A');
    expect(styled.borderStyle).toBe('dashed');
    expect(styled.borderColor).toBe('#8E2F25');
    expect(styled.bold).toBe(true);
    expect(styled.runs).toEqual([
      { start: 7, end: 11, italic: true },
      { start: 12, end: 19, bold: false },
    ]);

    // Reload preserves all rich options
    expect(store[TEXTBOX_STORAGE_KEY]).toContain('#D8C49A');
    useTextBoxesStore.setState({ textBoxes: [], past: [], future: [] });
    useTextBoxesStore.getState().hydrateFromStorage();
    const reloaded = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(reloaded.backgroundColor).toBe('#D8C49A');
    expect(reloaded.borderStyle).toBe('dashed');
    expect(reloaded.borderColor).toBe('#8E2F25');
    expect(reloaded.textStrokeColor).toBe('#1B1612');
    expect(reloaded.fontSize).toBe(0.58);
    expect(reloaded.align).toBe('center');
    expect(reloaded.bold).toBe(true);

    // Clear resets everything back to transparent defaults
    useTextBoxesStore.getState().clearFormatting(created.id);
    const reset = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(reset.backgroundColor).toBeNull();
    expect(reset.borderStyle).toBe('none');
    expect(reset.textStrokeColor).toBeNull();
    expect(reset.bold).toBe(false);
    expect(reset.italic).toBe(false);
    expect(reset.underline).toBe(false);
    expect(reset.textStyle).toBe('normal');
    expect(reset.align).toBe('left');
    expect(reset.fontSize).toBe(0.3);
    expect(reset.runs).toEqual([]);
  });

  it('supports numeric custom sizes, H1-H6/Paragraph/Caption styles per selection and whole-box, and preserves styles while editing unrelated text', () => {
    const store = installMockLocalStorage();

    const created = useTextBoxesStore
      .getState()
      .createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
    const initial = 'Heading Line\nBody note\nSmall caption';
    useTextBoxesStore.getState().finishEditing(created.id, initial);

    // Apply Heading 2 whole-box, then apply custom small numeric size (12 -> 0.15u) & underline to 'Body note', and Caption to 'Small caption'
    useTextBoxesStore.getState().setBoxTextStyle(created.id, 'h2');
    const bodyStart = initial.indexOf('Body note');
    const bodyEnd = bodyStart + 'Body note'.length;
    const capStart = initial.indexOf('Small caption');
    const capEnd = capStart + 'Small caption'.length;

    const smallWorld = displaySizeToWorldFontSize(12);
    useTextBoxesStore.getState().applyFontSizeToRange(created.id, bodyStart, bodyEnd, smallWorld);
    useTextBoxesStore.getState().applyUnderlineToRange(created.id, bodyStart, bodyEnd, true);
    useTextBoxesStore.getState().applyTextStyleToRange(created.id, capStart, capEnd, 'caption');
    useTextBoxesStore.getState().applyColorToRange(created.id, 0, 7, '#F6D860');

    const box = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(box.textStyle).toBe('h2');
    expect(box.fontSize).toBe(0.475);
    expect(box.bold).toBe(true);

    // Edit unrelated trailing text — existing runs stay intact
    useTextBoxesStore.getState().startEditing(created.id);
    useTextBoxesStore
      .getState()
      .updateDraftLive(created.id, 'Heading Line\nBody note\nSmall caption extra');
    useTextBoxesStore.getState().finishEditing(created.id);

    // Reload persistence preserves numeric size, heading styles, underline, and colors
    expect(store[TEXTBOX_STORAGE_KEY]).toContain('"caption"');
    useTextBoxesStore.setState({ textBoxes: [], past: [], future: [] });
    useTextBoxesStore.getState().hydrateFromStorage();
    const reloaded = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(reloaded.textStyle).toBe('h2');
    expect(reloaded.runs.some((r) => r.fontSize === smallWorld && r.underline === true)).toBe(true);
    expect(reloaded.runs.some((r) => r.textStyle === 'caption')).toBe(true);
    expect(reloaded.runs.some((r) => r.color === '#F6D860')).toBe(true);
  });

  it('toggles bullet/number/checklist blocks, toggles checkboxes, clears completed, sets strike, and persists across reload', () => {
    const store = installMockLocalStorage();

    const created = useTextBoxesStore
      .getState()
      .createTextBoxAt(-1.0, 1.0, DEFAULT_BOUNDS)!;
    const content = 'Interview witness\nCheck phone logs\nReview CCTV';
    useTextBoxesStore.getState().finishEditing(created.id, content);

    // Apply bullet list then switch lines 1 & 2 to checklist
    useTextBoxesStore.getState().toggleLineListType(created.id, [0], 'bullet');
    useTextBoxesStore.getState().toggleLineListType(created.id, [1, 2], 'check');
    useTextBoxesStore.getState().toggleCheckbox(created.id, 1);
    useTextBoxesStore.getState().setBoxStrike(created.id, true);

    const updated = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(updated.strike).toBe(true);
    expect(updated.blocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'check', checked: true },
      { type: 'check', checked: false },
    ]);

    // Uncheck all keeps checklist items intact
    useTextBoxesStore.getState().uncheckAllCheckboxes(created.id);
    expect(
      useTextBoxesStore.getState().textBoxes.find((b) => b.id === created.id)!.blocks[1]
    ).toEqual({ type: 'check', checked: false });

    // Re-check line 1 and Clear done removes only completed line
    useTextBoxesStore.getState().toggleCheckbox(created.id, 1);
    useTextBoxesStore.getState().clearCompletedCheckboxes(created.id);
    const cleaned = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(cleaned.text).toBe('Interview witness\nReview CCTV');
    expect(cleaned.blocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'check', checked: false },
    ]);

    // Undo restores cleared item cleanly
    expect(useTextBoxesStore.getState().undo()).toBe(true);
    const undone = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(undone.text).toBe(content);
    expect(undone.blocks[1].checked).toBe(true);

    // Storage reload preserves blocks and strike
    expect(store[TEXTBOX_STORAGE_KEY]).toContain('"bullet"');
    useTextBoxesStore.setState({ textBoxes: [], past: [], future: [] });
    useTextBoxesStore.getState().hydrateFromStorage();
    const reloaded = useTextBoxesStore
      .getState()
      .textBoxes.find((b) => b.id === created.id)!;
    expect(reloaded.strike).toBe(true);
    expect(reloaded.blocks).toEqual([
      { type: 'bullet', checked: false },
      { type: 'check', checked: true },
      { type: 'check', checked: false },
    ]);
  });
});
