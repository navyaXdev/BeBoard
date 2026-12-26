import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { TextBoxStatusToastView } from '../components/ui/BoardTextBoxEditorOverlay';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { DEFAULT_BOUNDS } from '../types/board';
import { MAX_TEXTBOXES, TEXTBOX_STORAGE_KEY } from '../types/textBox';
import { deleteCompletedTextBoxChecks } from './textBoxBlocks';

function installMockLocalStorage(
  initial: Record<string, string> = {},
  options?: { throwOnSet?: boolean }
) {
  const store: Record<string, string> = { ...initial };
  let setCalls = 0;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        setCalls += 1;
        if (options?.throwOnSet) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        store[k] = String(v);
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  return {
    store,
    getSetCalls: () => setCalls,
  };
}

function resetTextBoxStore(): void {
  useTextBoxesStore.setState({
    textBoxes: [],
    past: [],
    future: [],
    metadataParsedOk: true,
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
}

describe('TextBox consistency (AUD-TB-01)', () => {
  beforeEach(() => {
    installMockLocalStorage();
    resetTextBoxStore();
  });

  describe('feedback visibility (TextBoxStatusToastView & statusMessage)', () => {
    const renderCurrentToast = () =>
      renderToStaticMarkup(
        createElement(TextBoxStatusToastView, {
          statusMessage: useTextBoxesStore.getState().statusMessage,
          onDismiss: useTextBoxesStore.getState().clearStatusMessage,
        })
      );

    it('renders nothing when statusMessage is null', () => {
      expect(renderCurrentToast()).toBe('');
    });

    it('renders storage errors visibly with role="alert" even when no box is selected', () => {
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      installMockLocalStorage({}, { throwOnSet: true });

      useTextBoxesStore.getState().finishEditing(box.id, 'Will fail to persist');

      expect(useTextBoxesStore.getState().selectedTextBoxId).toBeNull();
      expect(useTextBoxesStore.getState().statusMessage).toMatch(/could not save/i);

      const html = renderCurrentToast();
      expect(html).toContain('role="alert"');
      expect(html).toContain('Could not save text box: browser storage is full.');

      useTextBoxesStore.getState().clearStatusMessage();
      expect(renderCurrentToast()).toBe('');
    });

    it('renders limit-reached feedback visibly with role="alert"', () => {
      const full = Array.from({ length: MAX_TEXTBOXES }, (_, i) => ({
        id: `tb-${i}`,
        text: `Item ${i}`,
        x: 0,
        y: 0,
        width: 2,
        height: 0.6,
        color: '#F2F0E6',
        fontFamily: 'barlow-condensed' as const,
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        blocks: [{ type: 'text' as const, checked: false }],
        textStyle: 'normal' as const,
        align: 'left' as const,
        backgroundColor: null,
        borderStyle: 'none' as const,
        borderColor: '#F2F0E6',
        textStrokeColor: null,
        runs: [],
        fontSize: 0.3,
        zIndex: i + 1,
        createdAt: 1000 + i,
      }));
      useTextBoxesStore.setState({ textBoxes: full });

      const result = useTextBoxesStore.getState().createTextBoxAt(1, 1, DEFAULT_BOUNDS);
      expect(result).toBeNull();

      const html = renderCurrentToast();
      expect(html).toContain('role="alert"');
      expect(html).toContain(`Text box limit reached (${MAX_TEXTBOXES}).`);
    });

    it('renders non-error removal notice with role="status" and avoids misleading success on storage failure', () => {
      const mock = installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(box.id, 'Done task');
      useTextBoxesStore.getState().toggleLineListType(box.id, [0], 'check');
      useTextBoxesStore.getState().toggleCheckbox(box.id, 0);

      expect(useTextBoxesStore.getState().clearCompletedCheckboxes(box.id)).toBe(true);
      expect(useTextBoxesStore.getState().statusMessage).toBe(
        'Cleared completed items; empty text box removed.'
      );
      const okHtml = renderCurrentToast();
      expect(okHtml).toContain('role="status"');
      expect(okHtml).toContain('Cleared completed items; empty text box removed.');
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])).toEqual([]);

      // Undo and fail storage on clearCompletedCheckboxes -> error alert, NOT removal notice
      expect(useTextBoxesStore.getState().undo()).toBe(true);
      installMockLocalStorage(mock.store, { throwOnSet: true });
      useTextBoxesStore.getState().clearCompletedCheckboxes(box.id);

      const errHtml = renderCurrentToast();
      expect(errHtml).toContain('role="alert"');
      expect(errHtml).toContain('Could not save text box: browser storage is full.');
      expect(errHtml).not.toContain('Cleared completed items; empty text box removed.');
    });

    it('does not emit misleading notifications on empty new-box cancel or no-op save', () => {
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().cancelEditing(box.id);
      expect(useTextBoxesStore.getState().statusMessage).toBeNull();

      const savedBox = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(savedBox.id, 'Keep me');
      useTextBoxesStore.getState().startEditing(savedBox.id);
      useTextBoxesStore.getState().finishEditing(savedBox.id, 'Keep me');
      expect(useTextBoxesStore.getState().statusMessage).toBeNull();
    });
  });

  describe('clearCompletedCheckboxes persistence and memory consistency', () => {
    it('returns empty string (not whitespace) when deleteCompletedTextBoxChecks removes every line', () => {
      const cleaned = deleteCompletedTextBoxChecks(
        'Task A\nTask B',
        [
          { type: 'check', checked: true },
          { type: 'check', checked: true },
        ],
        []
      );
      expect(cleaned.text).toBe('');
      expect(cleaned.blocks).toEqual([{ type: 'text', checked: false }]);
      expect(cleaned.runs).toEqual([]);
    });

    it('removes a text box from both memory and storage when all completed checkboxes are cleared, and supports Undo/Redo', () => {
      const mock = installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(1, 2, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(box.id, 'Task 1\nTask 2');
      useTextBoxesStore.getState().toggleLineListType(box.id, [0, 1], 'check');
      useTextBoxesStore.getState().toggleCheckbox(box.id, 0);
      useTextBoxesStore.getState().toggleCheckbox(box.id, 1);
      useTextBoxesStore.getState().startEditing(box.id);

      expect(useTextBoxesStore.getState().clearCompletedCheckboxes(box.id)).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes).toEqual([]);
      expect(useTextBoxesStore.getState().selectedTextBoxId).toBeNull();
      expect(useTextBoxesStore.getState().editingTextBoxId).toBeNull();
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])).toEqual([]);

      // Undo restores completed box in both memory and storage
      expect(useTextBoxesStore.getState().undo()).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes).toHaveLength(1);
      expect(useTextBoxesStore.getState().textBoxes[0].text).toBe('Task 1\nTask 2');
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])).toHaveLength(1);

      // Redo removes it again in both memory and storage
      expect(useTextBoxesStore.getState().redo()).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes).toEqual([]);
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])).toEqual([]);
    });

    it('removes a text box consistently when only whitespace lines remain after clearing completed checkboxes', () => {
      const mock = installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(box.id, 'Done item\n   ');
      useTextBoxesStore.getState().toggleLineListType(box.id, [0], 'check');
      useTextBoxesStore.getState().toggleCheckbox(box.id, 0);

      expect(useTextBoxesStore.getState().clearCompletedCheckboxes(box.id)).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes).toEqual([]);
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])).toEqual([]);
    });

    it('keeps meaningful text and incomplete checkboxes intact and no-ops when nothing is checked', () => {
      const mock = installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(box.id, 'Header note\nDone\nStill open');
      useTextBoxesStore.getState().toggleLineListType(box.id, [1, 2], 'check');

      const pastBefore = useTextBoxesStore.getState().past.length;
      const writesBefore = mock.getSetCalls();
      expect(useTextBoxesStore.getState().clearCompletedCheckboxes(box.id)).toBe(false);
      expect(useTextBoxesStore.getState().past).toHaveLength(pastBefore);
      expect(mock.getSetCalls()).toBe(writesBefore);

      useTextBoxesStore.getState().toggleCheckbox(box.id, 1);
      expect(useTextBoxesStore.getState().clearCompletedCheckboxes(box.id)).toBe(true);
      const remaining = useTextBoxesStore.getState().textBoxes[0];
      expect(remaining.text).toBe('Header note\nStill open');
      expect(remaining.blocks).toEqual([
        { type: 'text', checked: false },
        { type: 'check', checked: false },
      ]);
      expect(useTextBoxesStore.getState().statusMessage).toBeNull();
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])[0].text).toBe('Header note\nStill open');
    });
  });

  describe('editing draft baseline and Undo/Redo consistency', () => {
    it('cancelling after typing and mid-edit formatting restores the original persisted value and rolls back history', () => {
      const mock = installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(box.id, 'Original text');
      const pastAfterSave = useTextBoxesStore.getState().past.length;

      useTextBoxesStore.getState().startEditing(box.id);
      useTextBoxesStore.getState().updateDraftLive(box.id, 'Unsaved WIP');
      useTextBoxesStore.getState().setBoxBold(box.id, true);
      useTextBoxesStore.getState().cancelEditing(box.id);

      const restored = useTextBoxesStore.getState().textBoxes[0];
      expect(restored.text).toBe('Original text');
      expect(restored.bold).toBe(false);
      expect(useTextBoxesStore.getState().past).toHaveLength(pastAfterSave);
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])[0].text).toBe('Original text');
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])[0].bold).toBe(false);
    });

    it('cancelling a brand-new box after mid-edit formatting removes it from memory, storage, and history', () => {
      const mock = installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().updateDraftLive(box.id, 'Draft clue');
      useTextBoxesStore.getState().setBoxBold(box.id, true);

      useTextBoxesStore.getState().cancelEditing(box.id);

      expect(useTextBoxesStore.getState().textBoxes).toEqual([]);
      expect(useTextBoxesStore.getState().past).toEqual([]);
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])).toEqual([]);
    });

    it('finishing an edit after typing and mid-edit formatting never stores an uncommitted intermediate draft in Undo history', () => {
      installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(box.id, 'Original');

      useTextBoxesStore.getState().startEditing(box.id);
      useTextBoxesStore.getState().updateDraftLive(box.id, 'Updated');
      useTextBoxesStore.getState().setBoxBold(box.id, true);
      useTextBoxesStore.getState().finishEditing(box.id, 'Updated');

      expect(useTextBoxesStore.getState().textBoxes[0].text).toBe('Updated');
      expect(useTextBoxesStore.getState().textBoxes[0].bold).toBe(true);

      // Single Undo must jump straight back to 'Original', never unbolded 'Updated'
      expect(useTextBoxesStore.getState().undo()).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes[0].text).toBe('Original');
      expect(useTextBoxesStore.getState().textBoxes[0].bold).toBe(false);

      // Redo restores the committed updated state
      expect(useTextBoxesStore.getState().redo()).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes[0].text).toBe('Updated');
      expect(useTextBoxesStore.getState().textBoxes[0].bold).toBe(true);
    });

    it('does not push a duplicate undo entry when finishing a newly formatted box or saving unchanged text', () => {
      const mock = installMockLocalStorage();
      const created = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().updateDraftLive(created.id, 'Fresh note');
      useTextBoxesStore.getState().setBoxBold(created.id, true);
      useTextBoxesStore.getState().finishEditing(created.id, 'Fresh note');

      // Only 1 undo step: back to empty board []
      expect(useTextBoxesStore.getState().past).toHaveLength(1);
      expect(useTextBoxesStore.getState().undo()).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes).toEqual([]);
      expect(useTextBoxesStore.getState().redo()).toBe(true);
      expect(useTextBoxesStore.getState().textBoxes[0].text).toBe('Fresh note');

      // Edit -> type -> revert back to same text -> Done must not clear Redo or write storage
      useTextBoxesStore.getState().undo();
      useTextBoxesStore.getState().redo();
      useTextBoxesStore.getState().finishEditing(created.id, 'Fresh note');
      // Seed future stack
      useTextBoxesStore.getState().startEditing(created.id);
      useTextBoxesStore.getState().finishEditing(created.id, 'Version 2');
      useTextBoxesStore.getState().undo();
      expect(useTextBoxesStore.getState().future).toHaveLength(1);

      const writesBeforeNoop = mock.getSetCalls();
      const pastBeforeNoop = useTextBoxesStore.getState().past.length;
      useTextBoxesStore.getState().startEditing(created.id);
      useTextBoxesStore.getState().updateDraftLive(created.id, 'Temporary');
      useTextBoxesStore.getState().finishEditing(created.id, 'Fresh note');

      expect(useTextBoxesStore.getState().past).toHaveLength(pastBeforeNoop);
      expect(useTextBoxesStore.getState().future).toHaveLength(1);
      expect(mock.getSetCalls()).toBe(writesBeforeNoop);
    });

    it('keeps cancel baseline intact even after mid-edit undo', () => {
      installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().finishEditing(box.id, 'Baseline');

      useTextBoxesStore.getState().startEditing(box.id);
      useTextBoxesStore.getState().updateDraftLive(box.id, 'Edited draft');
      useTextBoxesStore.getState().setBoxBold(box.id, true);
      expect(useTextBoxesStore.getState().undo()).toBe(true);

      useTextBoxesStore.getState().cancelEditing(box.id);
      expect(useTextBoxesStore.getState().textBoxes[0].text).toBe('Baseline');
      expect(useTextBoxesStore.getState().textBoxes[0].bold).toBe(false);
    });

    it('removes a brand-new box from storage if emptied and finished after mid-edit formatting', () => {
      const mock = installMockLocalStorage();
      const box = useTextBoxesStore.getState().createTextBoxAt(0, 0, DEFAULT_BOUNDS)!;
      useTextBoxesStore.getState().updateDraftLive(box.id, 'Temp');
      useTextBoxesStore.getState().setBoxBold(box.id, true);

      expect(useTextBoxesStore.getState().finishEditing(box.id, '   ')).toBe(false);
      expect(useTextBoxesStore.getState().textBoxes).toEqual([]);
      expect(useTextBoxesStore.getState().past).toEqual([]);
      expect(JSON.parse(mock.store[TEXTBOX_STORAGE_KEY])).toEqual([]);
    });
  });
});
