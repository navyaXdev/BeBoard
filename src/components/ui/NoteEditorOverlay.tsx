import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  CheckSquare,
  Copy,
  Italic,
  List,
  ListOrdered,
  Pipette,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useNotesStore } from '../../store/useNotesStore';
import {
  MAX_NOTE_CHARS,
  MAX_NOTE_LINES,
  NOTE_ALIGN_ORDER,
  NOTE_COLOR_ORDER,
  NOTE_FONT_ORDER,
  NOTE_FONTS,
  NOTE_PALETTE,
  NOTE_SIZE_ORDER,
  NOTE_TEXT_SIZES,
  type NoteBlock,
  type NoteBlockType,
  getEffectiveFontStyle,
} from '../../types/note';
import {
  getPlainTextSelectionOffsets,
  renderRunsIntoEditor,
  restorePlainTextSelectionOffsets,
  serializeEditorElement,
} from '../../utils/editorDom';
import {
  alignBlocksToTextEdit,
  applyBackspaceAtLineStart,
  applyEnterKey,
  computeNumberLabels,
  createDefaultBlock,
  deleteDoneLines,
  detectAutoListTrigger,
  enforceNoteLimits,
  getChecklistProgress,
  getLineRanges,
  getTouchedLineIndices,
  normalizeBlocks,
  toggleBlockCheckAt,
  toggleLinesBlockType,
  uncheckAllBlocks,
} from '../../utils/noteBlocks';
import {
  NOTE_TEXT_COLOR_PRESETS,
  getContrastRatio,
  isPresetTextColor,
  normalizeHexColor,
} from '../../utils/noteColors';
import {
  alignRunsToTextEdit,
  applyColorToRange,
  getSelectionColorState,
  normalizeRuns,
  resetRangeColor,
  type ColorRun,
} from '../../utils/noteRuns';
import { computeNoteTextLayout } from '../../utils/noteTextLayout';

interface BarTooltip {
  text: string;
  anchorRect: DOMRect;
}

interface TextSelectionRange {
  start: number;
  end: number;
}

interface GutterLineMetric {
  top: number;
  height: number;
}

export function NoteEditorOverlay() {
  const editingNoteId = useNotesStore((s) => s.editingNoteId);
  const notes = useNotesStore((s) => s.notes);
  const recentColors = useNotesStore((s) => s.recentColors);
  const finishEditing = useNotesStore((s) => s.finishEditing);
  const updateNote = useNotesStore((s) => s.updateNote);
  const applyCustomTextColor = useNotesStore((s) => s.applyCustomTextColor);
  const recordCustomColor = useNotesStore((s) => s.recordCustomColor);
  const setStoreColorPopoverOpen = useNotesStore((s) => s.setColorPopoverOpen);
  const duplicateNote = useNotesStore((s) => s.duplicateNote);
  const deleteNote = useNotesStore((s) => s.deleteNote);

  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const note = editingNoteId
    ? notes.find((n) => n.id === editingNoteId) ?? null
    : null;

  const [draftText, setDraftText] = useState('');
  const [draftRuns, setDraftRuns] = useState<ColorRun[]>([]);
  const [draftBlocks, setDraftBlocks] = useState<NoteBlock[]>([createDefaultBlock()]);
  const [selectionRange, setSelectionRange] = useState<TextSelectionRange>({
    start: 0,
    end: 0,
  });
  const [gutterMetrics, setGutterMetrics] = useState<GutterLineMetric[]>([]);
  const [maxLinesWarning, setMaxLinesWarning] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteDone, setConfirmDeleteDone] = useState(false);
  const [tooltip, setTooltip] = useState<BarTooltip | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 16, top: 80 });

  // Custom colour popover & native picker guard state
  const [isColorPopoverOpen, setColorPopoverOpen] = useState(false);
  const [previewColor, setPreviewColor] = useState('#2B2118');
  const [hexDraft, setHexDraft] = useState('#2B2118');
  const [hexError, setHexError] = useState<string | null>(null);
  const [popoverPos, setPopoverPos] = useState<{ left: number; top: number }>({
    left: 16,
    top: 120,
  });

  const wrapperRef = useRef<HTMLDivElement>(null);
  const colorPopoverRef = useRef<HTMLDivElement>(null);
  const customSwatchBtnRef = useRef<HTMLButtonElement>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);
  const nativeColorInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const measureCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  // Refs synced immediately for imperative handlers (keydown, outside-click, IME, selection restore)
  const draftTextRef = useRef('');
  const draftRunsRef = useRef<ColorRun[]>([]);
  const draftBlocksRef = useRef<NoteBlock[]>([createDefaultBlock()]);
  const defaultColorRef = useRef('#2B2118');
  const noteAlignRef = useRef<'left' | 'center' | 'right'>('left');
  const isComposingRef = useRef(false);
  const justTypedSpaceRef = useRef(false);

  // Guard flag blocking outside-click & blur handlers while native OS colour dialog is open
  const pickerOpenRef = useRef(false);
  const savedSelectionRef = useRef<TextSelectionRange | null>(null);
  const popoverSelectionRef = useRef<TextSelectionRange | null>(null);
  const isColorPopoverOpenRef = useRef(false);
  const previewColorRef = useRef('#2B2118');

  isColorPopoverOpenRef.current = isColorPopoverOpen;
  previewColorRef.current = previewColor;
  if (note) {
    defaultColorRef.current = note.textColor;
    noteAlignRef.current = note.align;
  }

  useEffect(() => {
    setStoreColorPopoverOpen(isColorPopoverOpen);
    return () => setStoreColorPopoverOpen(false);
  }, [isColorPopoverOpen, setStoreColorPopoverOpen]);

  const captureSelection = useCallback((): TextSelectionRange | null => {
    const el = editorRef.current;
    if (!el) return savedSelectionRef.current;
    const live = getPlainTextSelectionOffsets(el);
    if (live) {
      savedSelectionRef.current = live;
      setSelectionRange(live);
      if (isColorPopoverOpenRef.current) {
        popoverSelectionRef.current = live;
      }
      return live;
    }
    return savedSelectionRef.current;
  }, []);

  const restoreEditorFocusAndSelection = useCallback(
    (explicitRange?: TextSelectionRange | null) => {
      window.requestAnimationFrame(() => {
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        const sel = explicitRange ?? savedSelectionRef.current;
        if (sel) {
          const max = draftTextRef.current.length;
          const clamped: TextSelectionRange = {
            start: Math.max(0, Math.min(sel.start, max)),
            end: Math.max(0, Math.min(sel.end, max)),
          };
          restorePlainTextSelectionOffsets(el, clamped.start, clamped.end);
          savedSelectionRef.current = clamped;
          setSelectionRange(clamped);
        }
      });
    },
    []
  );

  // Sync draft text, runs, blocks & initial DOM content only when entering edit mode for a note
  useEffect(() => {
    if (!note) return;
    const initialText = enforceNoteLimits(note.text);
    const initialRuns = normalizeRuns(note.runs, initialText.length, note.textColor);
    const initialBlocks = normalizeBlocks(note.blocks, initialText);

    draftTextRef.current = initialText;
    draftRunsRef.current = initialRuns;
    draftBlocksRef.current = initialBlocks;
    defaultColorRef.current = note.textColor;
    noteAlignRef.current = note.align;
    isComposingRef.current = false;
    justTypedSpaceRef.current = false;

    setDraftText(initialText);
    setDraftRuns(initialRuns);
    setDraftBlocks(initialBlocks);
    setMaxLinesWarning(false);
    setPreviewColor(note.textColor);
    setHexDraft(note.textColor);
    setHexError(null);
    setConfirmDelete(false);
    setConfirmDeleteDone(false);
    setColorPopoverOpen(false);
    pickerOpenRef.current = false;
    popoverSelectionRef.current = null;
    setTooltip(null);

    const endRange = { start: initialText.length, end: initialText.length };
    savedSelectionRef.current = endRange;
    setSelectionRange(endRange);

    const id = window.requestAnimationFrame(() => {
      const el = editorRef.current;
      if (el) {
        renderRunsIntoEditor(
          el,
          initialText,
          initialRuns,
          note.textColor,
          initialBlocks,
          note.align
        );
        el.focus();
        restorePlainTextSelectionOffsets(el, initialText.length, initialText.length);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [note?.id]);

  // Keep previewColor & note alignment synced when updated externally
  useEffect(() => {
    if (!note) return;
    defaultColorRef.current = note.textColor;
    noteAlignRef.current = note.align;
    setPreviewColor(note.textColor);
    setHexDraft(note.textColor);
    setHexError(null);
  }, [note?.textColor, note?.align]);

  // Re-apply per-line alignment styles when user changes note.align without losing cursor/DOM selection
  useEffect(() => {
    if (!note) return;
    const el = editorRef.current;
    if (!el) return;
    const blocks = draftBlocksRef.current;
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i] as HTMLElement;
      const block = blocks[i];
      if (child && child.hasAttribute('data-beboard-line')) {
        child.style.textAlign = !block || block.type === 'text' ? note.align : 'left';
      }
    }
  }, [note?.align]);

  // Track live cursor/selection changes inside the editor so savedSelectionRef is never stale
  useEffect(() => {
    if (!note) return;

    const onSelectionChange = () => {
      if (pickerOpenRef.current) return;
      const el = editorRef.current;
      if (!el || document.activeElement !== el) return;
      const live = getPlainTextSelectionOffsets(el);
      if (!live) return;
      savedSelectionRef.current = live;
      setSelectionRange((prev) =>
        prev.start === live.start && prev.end === live.end ? prev : live
      );
      if (isColorPopoverOpenRef.current) {
        popoverSelectionRef.current = live;
      }
    };

    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [note?.id]);

  // Measure [data-beboard-line] rows for pixel-locked gutter markers across wraps & resizes
  useLayoutEffect(() => {
    if (!note) return;
    const el = editorRef.current;
    if (!el) return;

    const measure = () => {
      const next: GutterLineMetric[] = [];
      for (let i = 0; i < el.children.length; i++) {
        const row = el.children[i] as HTMLElement;
        if (row.hasAttribute('data-beboard-line')) {
          next.push({
            top: row.offsetTop,
            height: row.offsetHeight,
          });
        }
      }
      setGutterMetrics(next);
    };

    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [
    note?.id,
    draftText,
    draftBlocks,
    note?.fontFamily,
    note?.textSize,
    note?.noteSize,
    note?.bold,
    note?.italic,
    note?.align,
  ]);

  // Keep wrapper strictly inside visualViewport (handles 375px mobile on-screen keyboard)
  useLayoutEffect(() => {
    if (!note) return;

    const placeOverlay = () => {
      const el = wrapperRef.current;
      const width = el ? el.offsetWidth : 340;
      const height = el ? el.offsetHeight : 330;
      const margin = 12;

      const vv = window.visualViewport;
      const vWidth = vv ? vv.width : window.innerWidth;
      const vHeight = vv ? vv.height : window.innerHeight;
      const vLeft = vv ? vv.offsetLeft : 0;
      const vTop = vv ? vv.offsetTop : 0;

      const projected = projectWorldToScreen
        ? projectWorldToScreen(note.x, note.y)
        : null;
      const targetX = projected
        ? projected.x - width / 2
        : vLeft + vWidth / 2 - width / 2;
      const targetY = projected
        ? projected.y - height * 0.62
        : vTop + vHeight / 2 - height / 2;

      setPos({
        left: Math.max(
          vLeft + margin,
          Math.min(vLeft + vWidth - width - margin, targetX)
        ),
        top: Math.max(
          vTop + margin,
          Math.min(vTop + vHeight - height - margin, targetY)
        ),
      });
    };

    placeOverlay();
    window.addEventListener('resize', placeOverlay);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', placeOverlay);
    vv?.addEventListener('scroll', placeOverlay);
    return () => {
      window.removeEventListener('resize', placeOverlay);
      vv?.removeEventListener('resize', placeOverlay);
      vv?.removeEventListener('scroll', placeOverlay);
    };
  }, [
    note?.id,
    note?.x,
    note?.y,
    note?.noteSize,
    confirmDelete,
    confirmDeleteDone,
    projectWorldToScreen,
  ]);

  // Position custom colour popover near the Custom swatch and clamp inside visualViewport
  useLayoutEffect(() => {
    if (!isColorPopoverOpen) return;

    const placePopover = () => {
      const pop = colorPopoverRef.current;
      const btn = customSwatchBtnRef.current;
      const popW = pop ? pop.offsetWidth : 260;
      const popH = pop ? pop.offsetHeight : 220;
      const margin = 12;

      const vv = window.visualViewport;
      const vWidth = vv ? vv.width : window.innerWidth;
      const vHeight = vv ? vv.height : window.innerHeight;
      const vLeft = vv ? vv.offsetLeft : 0;
      const vTop = vv ? vv.offsetTop : 0;

      const rect = btn?.getBoundingClientRect();
      const idealLeft = rect
        ? rect.left + rect.width / 2 - popW / 2
        : vLeft + vWidth / 2 - popW / 2;
      const idealTop = rect ? rect.bottom + 8 : pos.top + 56;

      setPopoverPos({
        left: Math.max(
          vLeft + margin,
          Math.min(vLeft + vWidth - popW - margin, idealLeft)
        ),
        top: Math.max(
          vTop + margin,
          Math.min(vTop + vHeight - popH - margin, idealTop)
        ),
      });
    };

    placePopover();
    window.addEventListener('resize', placePopover);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', placePopover);
    vv?.addEventListener('scroll', placePopover);
    return () => {
      window.removeEventListener('resize', placePopover);
      vv?.removeEventListener('resize', placePopover);
      vv?.removeEventListener('scroll', placePopover);
    };
  }, [isColorPopoverOpen, recentColors.length, hexError, pos.left, pos.top]);

  // Helper returning committed (defaultColor, runs, blocks) on finishEditing
  const resolveCommitPayload = useCallback((noteDefaultColor: string) => {
    const text = draftTextRef.current;
    let nextDefault = noteDefaultColor;
    let nextRuns = draftRunsRef.current;
    const nextBlocks = normalizeBlocks(draftBlocksRef.current, text);

    if (isColorPopoverOpenRef.current) {
      const popSel = popoverSelectionRef.current;
      const chosen = previewColorRef.current;
      if (popSel && popSel.end > popSel.start) {
        nextRuns = applyColorToRange(
          nextRuns,
          popSel.start,
          popSel.end,
          chosen,
          text.length,
          nextDefault
        );
      } else {
        nextDefault = chosen;
        nextRuns = normalizeRuns(nextRuns, text.length, nextDefault);
      }
    }

    return { text, nextDefault, nextRuns, nextBlocks };
  }, []);

  // Clear pickerOpen guard when OS colour dialog closes and restore focus + selection
  useEffect(() => {
    if (!note) return;
    let clearTimer: number | null = null;

    const onWindowFocus = () => {
      if (!pickerOpenRef.current) return;
      clearTimer = window.setTimeout(() => {
        if (!pickerOpenRef.current) return;
        pickerOpenRef.current = false;
        if (document.activeElement !== hexInputRef.current) {
          restoreEditorFocusAndSelection();
        }
      }, 120);
    };

    window.addEventListener('focus', onWindowFocus);
    return () => {
      if (clearTimer !== null) window.clearTimeout(clearTimer);
      window.removeEventListener('focus', onWindowFocus);
    };
  }, [note?.id, restoreEditorFocusAndSelection]);

  // Escape order: (1) native picker -> restore focus, (2) close custom colour popover, (3) finish editing
  useEffect(() => {
    if (!note) return;

    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (pickerOpenRef.current) {
        pickerOpenRef.current = false;
        restoreEditorFocusAndSelection();
        return;
      }

      if (isColorPopoverOpenRef.current) {
        setColorPopoverOpen(false);
        setPreviewColor(note.textColor);
        setHexDraft(note.textColor);
        setHexError(null);
        const el = editorRef.current;
        if (el) {
          renderRunsIntoEditor(
            el,
            draftTextRef.current,
            draftRunsRef.current,
            note.textColor,
            draftBlocksRef.current,
            noteAlignRef.current
          );
        }
        popoverSelectionRef.current = null;
        restoreEditorFocusAndSelection();
        return;
      }

      const { text, nextDefault, nextRuns, nextBlocks } = resolveCommitPayload(
        note.textColor
      );
      finishEditing(note.id, text, nextDefault, nextRuns, nextBlocks);
    };

    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => window.removeEventListener('keydown', onKeyDownCapture, true);
  }, [
    note?.id,
    note?.textColor,
    finishEditing,
    resolveCommitPayload,
    restoreEditorFocusAndSelection,
  ]);

  // Outside-click rule: formatting bar, colour popover, native picker, contentEditable + gutter,
  // and the edited 3D note itself all count as INSIDE. Blocked while pickerOpen is true.
  useEffect(() => {
    if (!note) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;

      if (pickerOpenRef.current) {
        if (target !== nativeColorInputRef.current) {
          pickerOpenRef.current = false;
        }
        return;
      }

      if (wrapperRef.current?.contains(target)) return;
      if ((e as PointerEvent & { __beboardEditingNote?: boolean }).__beboardEditingNote) {
        return;
      }

      const { text, nextDefault, nextRuns, nextBlocks } = resolveCommitPayload(
        note.textColor
      );
      finishEditing(note.id, text, nextDefault, nextRuns, nextBlocks);
    };

    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [note?.id, note?.textColor, finishEditing, resolveCommitPayload]);

  // While Custom popover is open with an active selection range, preview the dragged picker
  // colour inside the editor spans WITHOUT touching the store or 3D texture cache.
  useEffect(() => {
    if (!note || !isColorPopoverOpen) return;
    const popSel = popoverSelectionRef.current;
    if (!popSel || popSel.end <= popSel.start) return;
    const el = editorRef.current;
    if (!el) return;

    const previewRuns = applyColorToRange(
      draftRunsRef.current,
      popSel.start,
      popSel.end,
      previewColor,
      draftTextRef.current.length,
      note.textColor
    );
    renderRunsIntoEditor(
      el,
      draftTextRef.current,
      previewRuns,
      note.textColor,
      draftBlocksRef.current,
      note.align
    );

    if (document.activeElement === el) {
      restorePlainTextSelectionOffsets(el, popSel.start, popSel.end);
    }
  }, [isColorPopoverOpen, previewColor, note?.id, note?.textColor, note?.align]);

  // Commit updated text/runs/blocks into refs, state, and optionally rewrite DOM lines
  const commitEditorState = useCallback(
    (
      nextText: string,
      nextBlocks: NoteBlock[],
      nextRuns: ColorRun[],
      caretRange: TextSelectionRange,
      rewriteDom: boolean
    ) => {
      const el = editorRef.current;
      draftTextRef.current = nextText;
      draftBlocksRef.current = nextBlocks;
      draftRunsRef.current = nextRuns;
      setDraftText(nextText);
      setDraftBlocks(nextBlocks);
      setDraftRuns(nextRuns);

      if (nextText.split('\n').length < MAX_NOTE_LINES) {
        setMaxLinesWarning(false);
      }

      if (el && rewriteDom) {
        renderRunsIntoEditor(
          el,
          nextText,
          nextRuns,
          defaultColorRef.current,
          nextBlocks,
          noteAlignRef.current
        );
        restorePlainTextSelectionOffsets(el, caretRange.start, caretRange.end);
      }
      savedSelectionRef.current = caretRange;
      setSelectionRange(caretRange);
    },
    []
  );

  // Sync editor DOM -> draftText, draftBlocks & draftRuns without touching innerHTML during normal typing
  // so native Ctrl+Z / Ctrl+Y undo continues working cleanly.
  const syncFromEditorDom = useCallback(
    (enforceLimitsFlag: boolean, allowAutoTrigger: boolean) => {
      const el = editorRef.current;
      if (!el) return;

      const rawText = serializeEditorElement(el);
      const defaultCol = defaultColorRef.current;
      const curSel =
        getPlainTextSelectionOffsets(el) ?? {
          start: rawText.length,
          end: rawText.length,
        };

      let nextText = rawText;
      let needsDomRewrite = el.querySelectorAll('[data-beboard-line]').length === 0;
      const rawLineCount = rawText.split('\n').length;

      if (enforceLimitsFlag) {
        const limited = enforceNoteLimits(rawText);
        if (limited !== rawText) {
          nextText = limited;
          needsDomRewrite = true;
          if (rawLineCount > MAX_NOTE_LINES) {
            setMaxLinesWarning(true);
          }
        }
      }

      let nextBlocks = alignBlocksToTextEdit(
        draftTextRef.current,
        nextText,
        draftBlocksRef.current,
        'edit'
      );
      let nextRuns = alignRunsToTextEdit(
        draftTextRef.current,
        nextText,
        draftRunsRef.current,
        defaultCol
      );
      let caretPos = Math.min(curSel.end, nextText.length);

      if (allowAutoTrigger && !isComposingRef.current) {
        const auto = detectAutoListTrigger(
          nextText,
          nextBlocks,
          nextRuns,
          caretPos,
          defaultCol
        );
        if (auto.converted) {
          nextText = auto.text;
          nextBlocks = auto.blocks;
          nextRuns = auto.runs;
          caretPos = auto.caret;
          needsDomRewrite = true;
        }
      }

      if (nextBlocks.length !== el.querySelectorAll('[data-beboard-line]').length) {
        needsDomRewrite = true;
      }

      commitEditorState(
        nextText,
        nextBlocks,
        nextRuns,
        { start: caretPos, end: caretPos },
        needsDomRewrite
      );
    },
    [commitEditorState]
  );

  // Insert plain text (used for partial typing overflow or plain-text multi-line paste)
  const insertPlainTextAtSelection = useCallback(
    (rawSnippet: string, mode: 'edit' | 'paste') => {
      const el = editorRef.current;
      if (!el) return;

      const curText = draftTextRef.current;
      const sel =
        getPlainTextSelectionOffsets(el) ??
        savedSelectionRef.current ?? { start: curText.length, end: curText.length };
      const start = Math.max(0, Math.min(sel.start, curText.length));
      const end = Math.max(start, Math.min(sel.end, curText.length));

      const beforeText = curText.slice(0, start);
      const afterText = curText.slice(end);
      const cleaned = rawSnippet.replace(/\r/g, '');

      // Enforce 12 logical lines first, then 280 plain-text chars
      const existingOutsideSelectionLines =
        (beforeText + afterText).split('\n').length;
      const maxAllowedExtraNewlines = Math.max(
        0,
        MAX_NOTE_LINES - existingOutsideSelectionLines
      );
      const snippetParts = cleaned.split('\n');
      let lineTrimmedSnippet = cleaned;
      let hitLineCap = false;
      if (snippetParts.length - 1 > maxAllowedExtraNewlines) {
        lineTrimmedSnippet = snippetParts
          .slice(0, maxAllowedExtraNewlines + 1)
          .join('\n');
        hitLineCap = true;
      }

      const remainingChars = Math.max(
        0,
        MAX_NOTE_CHARS - (beforeText.length + afterText.length)
      );
      const finalSnippet = lineTrimmedSnippet.slice(0, remainingChars);

      if (hitLineCap) {
        setMaxLinesWarning(true);
      }

      if (finalSnippet.length === 0 && start === end) return;

      const nextText = beforeText + finalSnippet + afterText;
      const nextBlocks = alignBlocksToTextEdit(
        curText,
        nextText,
        draftBlocksRef.current,
        mode
      );
      const nextRuns = alignRunsToTextEdit(
        curText,
        nextText,
        draftRunsRef.current,
        defaultColorRef.current
      );
      const caret = start + finalSnippet.length;

      commitEditorState(nextText, nextBlocks, nextRuns, { start: caret, end: caret }, true);
    },
    [commitEditorState]
  );

  // Compute real fit & "text reduced" status including marker gutter indent and badge space
  const textLayout = useMemo(() => {
    if (!note) {
      return {
        fontSizePx: 22,
        targetSizePx: 22,
        lines: [],
        reduced: false,
        padX: 34,
        topY: 90,
        progress: { done: 0, total: 0 },
        checkboxHitZones: [],
      };
    }
    const fontCfg = NOTE_FONTS[note.fontFamily];
    const eff = getEffectiveFontStyle(note.fontFamily, note.bold, note.italic);

    if (typeof document !== 'undefined' && !measureCtxRef.current) {
      const c = document.createElement('canvas');
      measureCtxRef.current = c.getContext('2d');
    }

    return computeNoteTextLayout({
      text: draftText,
      textSize: note.textSize,
      noteSize: note.noteSize,
      fontFamily: note.fontFamily,
      runs: draftRuns,
      blocks: draftBlocks,
      textColor: note.textColor,
      measureWidth: (segment, px) => {
        const ctx = measureCtxRef.current;
        if (!ctx) return segment.length * px * 0.48;
        ctx.font = `${eff.style} ${eff.weight} ${px}px ${fontCfg.cssFamily}`;
        return ctx.measureText(segment).width;
      },
    });
  }, [
    draftText,
    draftRuns,
    draftBlocks,
    note?.textColor,
    note?.textSize,
    note?.noteSize,
    note?.fontFamily,
    note?.bold,
    note?.italic,
  ]);

  if (!note) return null;

  const palette = NOTE_PALETTE[note.color];
  const fontCfg = NOTE_FONTS[note.fontFamily];
  const effStyle = getEffectiveFontStyle(note.fontFamily, note.bold, note.italic);

  const activePopoverSel = isColorPopoverOpen ? popoverSelectionRef.current : null;
  const previewIsDefault =
    isColorPopoverOpen && (!activePopoverSel || activePopoverSel.end <= activePopoverSel.start);
  const displayDefaultColor = previewIsDefault ? previewColor : note.textColor;
  const displayRuns =
    isColorPopoverOpen && activePopoverSel && activePopoverSel.end > activePopoverSel.start
      ? applyColorToRange(
          draftRuns,
          activePopoverSel.start,
          activePopoverSel.end,
          previewColor,
          draftText.length,
          note.textColor
        )
      : draftRuns;

  const hasSelection = selectionRange.end > selectionRange.start;
  const selColorState = getSelectionColorState(
    displayRuns,
    selectionRange.start,
    selectionRange.end,
    draftText.length,
    displayDefaultColor
  );

  // Low contrast checks full-strength colours, never dimmed by checked-line opacity
  const minContrast = selColorState.colors.reduce(
    (min, hex) => Math.min(min, getContrastRatio(hex, palette.paper)),
    Infinity
  );
  const isLowContrast = minContrast < 3;
  const isSingleCustomActive =
    !selColorState.isMixed &&
    selColorState.color !== null &&
    !isPresetTextColor(selColorState.color);

  const touchedLines = getTouchedLineIndices(
    draftText,
    selectionRange.start,
    selectionRange.end
  );
  const allTouchedAre = (t: Exclude<NoteBlockType, 'text'>) =>
    touchedLines.length > 0 && touchedLines.every((idx) => draftBlocks[idx]?.type === t);

  const progress = getChecklistProgress(draftBlocks);
  const numberLabels = computeNumberLabels(draftBlocks);
  const hasAnyListMarker = draftBlocks.some((b) => b.type !== 'text');
  const lineRanges = getLineRanges(draftText);

  const getLineMarkerColor = (lineIdx: number): string => {
    const startOffset = lineRanges[lineIdx]?.start ?? 0;
    const hitRun = displayRuns.find(
      (r) => startOffset >= r.start && startOffset < r.end
    );
    return hitRun ? hitRun.color : displayDefaultColor;
  };

  // Readable editor font size (>= 16px at every zoom level & camera preset)
  const previewFontPx = Math.max(16, Math.round(textLayout.fontSizePx * 0.62));

  const patchNote = (patch: Parameters<typeof updateNote>[1]) => {
    const currentBounds = useBoardStore.getState().bounds;
    updateNote(note.id, patch, currentBounds);
    restoreEditorFocusAndSelection();
  };

  const keepSelectionOnMouseDown = (e: React.MouseEvent) => {
    captureSelection();
    e.preventDefault();
  };

  const showTip = (text: string, el: HTMLElement) => {
    setTooltip({ text, anchorRect: el.getBoundingClientRect() });
  };
  const hideTip = () => setTooltip(null);

  const handleToggleListType = (targetType: Exclude<NoteBlockType, 'text'>) => {
    const currentBounds = useBoardStore.getState().bounds;
    const sel =
      captureSelection() ?? savedSelectionRef.current ?? { start: 0, end: 0 };
    const linesToToggle = getTouchedLineIndices(
      draftTextRef.current,
      sel.start,
      sel.end
    );
    const nextBlocks = toggleLinesBlockType(
      draftBlocksRef.current,
      linesToToggle,
      targetType
    );

    commitEditorState(
      draftTextRef.current,
      nextBlocks,
      draftRunsRef.current,
      sel,
      true
    );
    updateNote(
      note.id,
      {
        text: draftTextRef.current,
        runs: draftRunsRef.current,
        blocks: nextBlocks,
      },
      currentBounds
    );
    restoreEditorFocusAndSelection(sel);
  };

  const handleToggleGutterCheck = (
    lineIdx: number,
    preserveEditorFocus: boolean
  ) => {
    const currentBounds = useBoardStore.getState().bounds;
    const sel =
      savedSelectionRef.current ?? {
        start: draftTextRef.current.length,
        end: draftTextRef.current.length,
      };
    const nextBlocks = toggleBlockCheckAt(draftBlocksRef.current, lineIdx);

    draftBlocksRef.current = nextBlocks;
    setDraftBlocks(nextBlocks);

    if (editorRef.current) {
      renderRunsIntoEditor(
        editorRef.current,
        draftTextRef.current,
        draftRunsRef.current,
        note.textColor,
        nextBlocks,
        note.align
      );
      if (preserveEditorFocus) {
        restorePlainTextSelectionOffsets(editorRef.current, sel.start, sel.end);
      }
    }

    updateNote(
      note.id,
      {
        text: draftTextRef.current,
        runs: draftRunsRef.current,
        blocks: nextBlocks,
      },
      currentBounds
    );
    if (preserveEditorFocus) {
      restoreEditorFocusAndSelection(sel);
    }
  };

  const handleUncheckAll = () => {
    const currentBounds = useBoardStore.getState().bounds;
    const sel =
      captureSelection() ?? savedSelectionRef.current ?? { start: 0, end: 0 };
    const nextBlocks = uncheckAllBlocks(draftBlocksRef.current);

    commitEditorState(
      draftTextRef.current,
      nextBlocks,
      draftRunsRef.current,
      sel,
      true
    );
    updateNote(
      note.id,
      { text: draftTextRef.current, runs: draftRunsRef.current, blocks: nextBlocks },
      currentBounds
    );
    restoreEditorFocusAndSelection(sel);
  };

  const handleConfirmDeleteDone = () => {
    const currentBounds = useBoardStore.getState().bounds;
    const res = deleteDoneLines(
      draftTextRef.current,
      draftBlocksRef.current,
      draftRunsRef.current,
      note.textColor
    );

    const nextRange = { start: 0, end: 0 };
    setConfirmDeleteDone(false);
    commitEditorState(res.text, res.blocks, res.runs, nextRange, true);
    updateNote(
      note.id,
      { text: res.text, blocks: res.blocks, runs: res.runs },
      currentBounds
    );
    restoreEditorFocusAndSelection(nextRange);
  };

  const applyChosenColor = (rawHex: string, fromCustomSource: boolean) => {
    const norm = normalizeHexColor(rawHex);
    if (!norm) return;

    const currentBounds = useBoardStore.getState().bounds;
    const sel = captureSelection() ?? savedSelectionRef.current;
    const el = editorRef.current;
    const text = draftTextRef.current;

    if (sel && sel.end > sel.start) {
      const nextRuns = applyColorToRange(
        draftRunsRef.current,
        sel.start,
        sel.end,
        norm,
        text.length,
        note.textColor
      );
      draftRunsRef.current = nextRuns;
      setDraftRuns(nextRuns);

      if (el) {
        renderRunsIntoEditor(
          el,
          text,
          nextRuns,
          note.textColor,
          draftBlocksRef.current,
          note.align
        );
      }

      if (fromCustomSource) {
        recordCustomColor(norm);
      }
      updateNote(
        note.id,
        { text, runs: nextRuns, blocks: draftBlocksRef.current },
        currentBounds
      );
      setPreviewColor(norm);
      setHexDraft(norm);
      setHexError(null);
      setColorPopoverOpen(false);
      popoverSelectionRef.current = null;
      restoreEditorFocusAndSelection(sel);
      return;
    }

    const nextRuns = normalizeRuns(draftRunsRef.current, text.length, norm);
    draftRunsRef.current = nextRuns;
    defaultColorRef.current = norm;
    setDraftRuns(nextRuns);

    if (el) {
      renderRunsIntoEditor(
        el,
        text,
        nextRuns,
        norm,
        draftBlocksRef.current,
        note.align
      );
    }

    if (fromCustomSource) {
      applyCustomTextColor(note.id, norm);
      updateNote(
        note.id,
        { text, textColor: norm, runs: nextRuns, blocks: draftBlocksRef.current },
        currentBounds
      );
    } else {
      updateNote(
        note.id,
        { text, textColor: norm, runs: nextRuns, blocks: draftBlocksRef.current },
        currentBounds
      );
    }

    setPreviewColor(norm);
    setHexDraft(norm);
    setHexError(null);
    setColorPopoverOpen(false);
    popoverSelectionRef.current = null;
    restoreEditorFocusAndSelection(sel);
  };

  const handleResetSelectionColor = () => {
    const sel = captureSelection() ?? savedSelectionRef.current;
    if (!sel || sel.end <= sel.start) return;

    const currentBounds = useBoardStore.getState().bounds;
    const text = draftTextRef.current;
    const nextRuns = resetRangeColor(
      draftRunsRef.current,
      sel.start,
      sel.end,
      text.length,
      note.textColor
    );

    draftRunsRef.current = nextRuns;
    setDraftRuns(nextRuns);

    if (editorRef.current) {
      renderRunsIntoEditor(
        editorRef.current,
        text,
        nextRuns,
        note.textColor,
        draftBlocksRef.current,
        note.align
      );
    }
    updateNote(
      note.id,
      { text, runs: nextRuns, blocks: draftBlocksRef.current },
      currentBounds
    );
    restoreEditorFocusAndSelection(sel);
  };

  const validateHexInput = (applyImmediately: boolean) => {
    const normalized = normalizeHexColor(hexDraft);
    if (!normalized) {
      setHexError('Enter a valid #RGB or #RRGGBB hex');
      return;
    }
    setHexError(null);
    setPreviewColor(normalized);
    setHexDraft(normalized);

    if (applyImmediately) {
      applyChosenColor(normalized, true);
    }
  };

  const handleDuplicate = () => {
    const currentBounds = useBoardStore.getState().bounds;
    duplicateNote(
      note.id,
      currentBounds,
      draftTextRef.current,
      note.textColor,
      draftRunsRef.current,
      draftBlocksRef.current
    );
  };

  const handleDeleteClick = () => {
    if (draftTextRef.current.trim().length === 0) {
      deleteNote(note.id);
      return;
    }
    setConfirmDelete(true);
  };

  return (
    <div
      ref={wrapperRef}
      role="dialog"
      aria-label="Edit and format sticky note"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
      }}
      className="fixed z-40 flex w-[min(36rem,calc(100vw-24px))] flex-col items-center gap-2"
    >
      {/* Floating paper tooltip for formatting bar buttons */}
      {tooltip && (
        <div
          role="tooltip"
          style={{
            left: `${Math.max(12, Math.min(window.innerWidth - 220, tooltip.anchorRect.left))}px`,
            top: `${Math.max(8, tooltip.anchorRect.top - 32)}px`,
          }}
          className="pointer-events-none fixed z-50 whitespace-nowrap rounded-[3px] border border-[#5B4735] bg-[#2B2118] px-2 py-1 font-hud-data text-xs font-semibold text-[#EADBB8] shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
        >
          {tooltip.text}
        </div>
      )}

      {/* Compact Paper Formatting Bar above the note */}
      <div
        role="toolbar"
        aria-label="Sticky note formatting"
        onMouseDown={keepSelectionOnMouseDown}
        className="hud-paper-sheet hud-paper-curl relative max-h-[38vh] w-full overflow-y-auto rounded-[4px] px-2.5 py-2"
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-1 top-1" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-1 top-1" />

        <div className="relative flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {/* Group 1: Text Size */}
          <div className="flex items-center gap-1" aria-label="Text size">
            {NOTE_TEXT_SIZES.map((sz) => (
              <button
                key={sz.id}
                type="button"
                onMouseDown={keepSelectionOnMouseDown}
                onMouseEnter={(e) => showTip(`Text size: ${sz.label}`, e.currentTarget)}
                onMouseLeave={hideTip}
                onFocus={(e) => showTip(`Text size: ${sz.label}`, e.currentTarget)}
                onBlur={hideTip}
                onClick={() => patchNote({ textSize: sz.id })}
                aria-pressed={note.textSize === sz.id}
                aria-label={`Text size ${sz.label}`}
                className="hud-key min-h-[30px] min-w-[28px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
              >
                {sz.label}
              </button>
            ))}
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 2: Font */}
          <div className="flex items-center gap-1" aria-label="Font family">
            {NOTE_FONT_ORDER.map((fId) => {
              const cfg = NOTE_FONTS[fId];
              return (
                <button
                  key={fId}
                  type="button"
                  onMouseDown={keepSelectionOnMouseDown}
                  onMouseEnter={(e) => showTip(`Font: ${cfg.label}`, e.currentTarget)}
                  onMouseLeave={hideTip}
                  onFocus={(e) => showTip(`Font: ${cfg.label}`, e.currentTarget)}
                  onBlur={hideTip}
                  onClick={() => patchNote({ fontFamily: fId })}
                  aria-pressed={note.fontFamily === fId}
                  aria-label={`Font ${cfg.label}`}
                  className="hud-key min-h-[30px] rounded-[2px] px-2 font-hud-data text-xs font-bold leading-none"
                >
                  {cfg.shortLabel}
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 3: Bold & Italic */}
          <div className="flex items-center gap-1" aria-label="Text style">
            <button
              type="button"
              disabled={!fontCfg.supportsBold}
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) =>
                showTip(
                  fontCfg.supportsBold ? 'Bold' : `Bold unavailable for ${fontCfg.label}`,
                  e.currentTarget
                )
              }
              onMouseLeave={hideTip}
              onFocus={(e) =>
                showTip(
                  fontCfg.supportsBold ? 'Bold' : `Bold unavailable for ${fontCfg.label}`,
                  e.currentTarget
                )
              }
              onBlur={hideTip}
              onClick={() => patchNote({ bold: !note.bold })}
              aria-pressed={fontCfg.supportsBold ? note.bold : false}
              aria-label="Bold"
              className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
            >
              <Bold className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              disabled={!fontCfg.supportsItalic}
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) =>
                showTip(
                  fontCfg.supportsItalic
                    ? 'Italic'
                    : `Italic unavailable for ${fontCfg.label}`,
                  e.currentTarget
                )
              }
              onMouseLeave={hideTip}
              onFocus={(e) =>
                showTip(
                  fontCfg.supportsItalic
                    ? 'Italic'
                    : `Italic unavailable for ${fontCfg.label}`,
                  e.currentTarget
                )
              }
              onBlur={hideTip}
              onClick={() => patchNote({ italic: !note.italic })}
              aria-pressed={fontCfg.supportsItalic ? note.italic : false}
              aria-label="Italic"
              className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 4: Lists (Bullet, Numbered, Checklist) */}
          <div className="flex items-center gap-1" aria-label="Lists">
            <button
              type="button"
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) => showTip('Bullet list', e.currentTarget)}
              onMouseLeave={hideTip}
              onFocus={(e) => showTip('Bullet list', e.currentTarget)}
              onBlur={hideTip}
              onClick={() => handleToggleListType('bullet')}
              aria-pressed={allTouchedAre('bullet')}
              aria-label="Bullet list"
              className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
            >
              <List className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) => showTip('Numbered list', e.currentTarget)}
              onMouseLeave={hideTip}
              onFocus={(e) => showTip('Numbered list', e.currentTarget)}
              onBlur={hideTip}
              onClick={() => handleToggleListType('number')}
              aria-pressed={allTouchedAre('number')}
              aria-label="Numbered list"
              className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
            >
              <ListOrdered className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) => showTip('Checklist', e.currentTarget)}
              onMouseLeave={hideTip}
              onFocus={(e) => showTip('Checklist', e.currentTarget)}
              onBlur={hideTip}
              onClick={() => handleToggleListType('check')}
              aria-pressed={allTouchedAre('check')}
              aria-label="Checklist"
              className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
            >
              <CheckSquare className="h-3.5 w-3.5" />
            </button>
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 5: Text Colour */}
          <div className="flex flex-wrap items-center gap-1" aria-label="Text colour">
            {NOTE_TEXT_COLOR_PRESETS.map((preset) => {
              const active = !selColorState.isMixed && selColorState.color === preset.hex;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onMouseDown={keepSelectionOnMouseDown}
                  onMouseEnter={(e) =>
                    showTip(`${preset.label} (${preset.hex})`, e.currentTarget)
                  }
                  onMouseLeave={hideTip}
                  onFocus={(e) =>
                    showTip(`${preset.label} (${preset.hex})`, e.currentTarget)
                  }
                  onBlur={hideTip}
                  onClick={() => applyChosenColor(preset.hex, false)}
                  aria-pressed={active}
                  aria-label={`Text colour ${preset.label} (${preset.hex})`}
                  style={{ backgroundColor: preset.hex }}
                  className={[
                    'h-[24px] w-[24px] rounded-full border transition-transform',
                    active
                      ? 'scale-110 border-2 border-[#2B2118] ring-2 ring-[#2B2118] ring-offset-1 ring-offset-[#D8C49A]'
                      : 'border-[#2B2118]/55 hover:scale-105',
                  ].join(' ')}
                />
              );
            })}

            <button
              ref={customSwatchBtnRef}
              type="button"
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) =>
                showTip(
                  selColorState.isMixed
                    ? 'Custom colour (mixed selection)'
                    : isSingleCustomActive && selColorState.color
                      ? `Custom (${selColorState.color})`
                      : 'Custom colour',
                  e.currentTarget
                )
              }
              onMouseLeave={hideTip}
              onFocus={(e) =>
                showTip(
                  selColorState.isMixed
                    ? 'Custom colour (mixed selection)'
                    : isSingleCustomActive && selColorState.color
                      ? `Custom (${selColorState.color})`
                      : 'Custom colour',
                  e.currentTarget
                )
              }
              onBlur={hideTip}
              onClick={() => {
                const cur = captureSelection();
                popoverSelectionRef.current = cur;
                const seed =
                  (!selColorState.isMixed && selColorState.color) || note.textColor;
                setPreviewColor(seed);
                setHexDraft(seed);
                setHexError(null);
                setColorPopoverOpen((open) => !open);
              }}
              aria-expanded={isColorPopoverOpen}
              aria-haspopup="dialog"
              aria-pressed={isSingleCustomActive}
              aria-label={
                selColorState.isMixed
                  ? 'Custom text colour (mixed selection)'
                  : isSingleCustomActive && selColorState.color
                    ? `Custom text colour (${selColorState.color})`
                    : 'Custom text colour'
              }
              style={
                isSingleCustomActive && selColorState.color
                  ? { backgroundColor: selColorState.color }
                  : {
                      background:
                        'conic-gradient(#B3261E, #C25912, #1F6B43, #1F4E9C, #6B2D8B, #B3261E)',
                    }
              }
              className={[
                'relative flex h-[24px] w-[24px] items-center justify-center rounded-full border transition-transform',
                isSingleCustomActive || isColorPopoverOpen
                  ? 'scale-110 border-2 border-[#2B2118] ring-2 ring-[#2B2118] ring-offset-1 ring-offset-[#D8C49A]'
                  : 'border-[#2B2118]/65 hover:scale-105',
              ].join(' ')}
            >
              <Pipette
                className={[
                  'h-3 w-3',
                  isSingleCustomActive &&
                  selColorState.color &&
                  getContrastRatio('#FFFFFF', selColorState.color) > 3
                    ? 'text-white'
                    : 'text-[#2B2118] drop-shadow-[0_0_2px_rgba(255,255,255,0.85)]',
                ].join(' ')}
              />
            </button>

            {selColorState.isMixed && (
              <span
                role="status"
                aria-label="Selection contains mixed text colours"
                className="rounded-[2px] border border-[#2B2118]/60 bg-[#EADBB8] px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[#2B2118]"
              >
                mixed
              </span>
            )}

            <button
              type="button"
              disabled={!hasSelection}
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) =>
                showTip(
                  hasSelection
                    ? 'Reset selection to default colour'
                    : 'Select text to reset its colour',
                  e.currentTarget
                )
              }
              onMouseLeave={hideTip}
              onFocus={(e) =>
                showTip(
                  hasSelection
                    ? 'Reset selection to default colour'
                    : 'Select text to reset its colour',
                  e.currentTarget
                )
              }
              onBlur={hideTip}
              onClick={handleResetSelectionColor}
              aria-label="Reset selection colour to default"
              className="hud-key flex min-h-[26px] items-center gap-1 rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>

            {isLowContrast && (
              <span
                role="status"
                aria-label={`Low contrast warning (${minContrast.toFixed(1)}:1)`}
                className="ml-0.5 inline-flex items-center gap-1 rounded-[2px] border border-[#8E2F25]/70 bg-[#8E2F25]/12 px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[#8E2F25]"
              >
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>Low contrast</span>
              </span>
            )}
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 6: Alignment */}
          <div className="flex items-center gap-1" aria-label="Text alignment">
            {NOTE_ALIGN_ORDER.map((al) => {
              const Icon =
                al === 'left'
                  ? AlignLeft
                  : al === 'center'
                    ? AlignCenter
                    : AlignRight;
              const label =
                al === 'left' ? 'Align left' : al === 'center' ? 'Align center' : 'Align right';
              return (
                <button
                  key={al}
                  type="button"
                  onMouseDown={keepSelectionOnMouseDown}
                  onMouseEnter={(e) => showTip(label, e.currentTarget)}
                  onMouseLeave={hideTip}
                  onFocus={(e) => showTip(label, e.currentTarget)}
                  onBlur={hideTip}
                  onClick={() => patchNote({ align: al })}
                  aria-pressed={note.align === al}
                  aria-label={label}
                  className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 7: Note Size */}
          <div className="flex items-center gap-1" aria-label="Note size">
            {NOTE_SIZE_ORDER.map((nsId) => {
              const label = nsId === 'small' ? 'S' : nsId === 'medium' ? 'M' : 'L';
              const full =
                nsId === 'small' ? 'Small note' : nsId === 'medium' ? 'Medium note' : 'Large note';
              return (
                <button
                  key={nsId}
                  type="button"
                  onMouseDown={keepSelectionOnMouseDown}
                  onMouseEnter={(e) => showTip(full, e.currentTarget)}
                  onMouseLeave={hideTip}
                  onFocus={(e) => showTip(full, e.currentTarget)}
                  onBlur={hideTip}
                  onClick={() => patchNote({ noteSize: nsId })}
                  aria-pressed={note.noteSize === nsId}
                  aria-label={full}
                  className="hud-key min-h-[30px] min-w-[28px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
                >
                  {label}
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 8: Duplicate & Delete */}
          <div className="flex items-center gap-1" aria-label="Note actions">
            <button
              type="button"
              onMouseDown={keepSelectionOnMouseDown}
              onMouseEnter={(e) => showTip('Duplicate note', e.currentTarget)}
              onMouseLeave={hideTip}
              onFocus={(e) => showTip('Duplicate note', e.currentTarget)}
              onBlur={hideTip}
              onClick={handleDuplicate}
              aria-label="Duplicate note"
              className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                onMouseDown={keepSelectionOnMouseDown}
                onMouseEnter={(e) => showTip('Delete note', e.currentTarget)}
                onMouseLeave={hideTip}
                onFocus={(e) => showTip('Delete note', e.currentTarget)}
                onBlur={hideTip}
                onClick={handleDeleteClick}
                aria-label="Delete note"
                className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
              >
                <Trash2 className="h-3.5 w-3.5 text-[#8E2F25]" />
              </button>
            ) : (
              <div className="flex items-center gap-1 rounded-[2px] border border-[#8E2F25] bg-[#EADBB8] px-1.5 py-0.5">
                <span className="font-hud-data text-xs font-bold text-[#8E2F25]">
                  Delete?
                </span>
                <button
                  type="button"
                  onMouseDown={keepSelectionOnMouseDown}
                  onClick={() => deleteNote(note.id)}
                  aria-label="Confirm delete note"
                  className="rounded-[2px] bg-[#8E2F25] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[#EADBB8]"
                >
                  Yes
                </button>
                <button
                  type="button"
                  onMouseDown={keepSelectionOnMouseDown}
                  onClick={() => setConfirmDelete(false)}
                  aria-label="Cancel delete note"
                  className="rounded-[2px] border border-[#2B2118] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[#2B2118]"
                >
                  No
                </button>
              </div>
            )}
          </div>

          {/* Checklist Progress & Clean-Up Actions (only shown when note has checkbox lines) */}
          {progress.total > 0 && (
            <>
              <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />
              <div
                className="flex flex-wrap items-center gap-1.5"
                aria-label="Checklist actions"
              >
                <span
                  role="status"
                  aria-label={`Checklist progress ${progress.done} of ${progress.total} done`}
                  className="rounded-[2px] border border-[#2B2118]/45 bg-[#EFE3C7] px-1.5 py-1 font-hud-data text-xs font-bold leading-none text-[#2B2118]"
                >
                  {progress.done}/{progress.total}
                </span>

                <button
                  type="button"
                  disabled={progress.done === 0}
                  onMouseDown={keepSelectionOnMouseDown}
                  onMouseEnter={(e) => showTip('Uncheck all checkboxes', e.currentTarget)}
                  onMouseLeave={hideTip}
                  onFocus={(e) => showTip('Uncheck all checkboxes', e.currentTarget)}
                  onBlur={hideTip}
                  onClick={handleUncheckAll}
                  aria-label="Uncheck all"
                  className="hud-key min-h-[28px] rounded-[2px] px-2 font-hud-data text-xs font-bold leading-none"
                >
                  Uncheck all
                </button>

                {!confirmDeleteDone ? (
                  <button
                    type="button"
                    disabled={progress.done === 0}
                    onMouseDown={keepSelectionOnMouseDown}
                    onMouseEnter={(e) => showTip('Delete checked lines', e.currentTarget)}
                    onMouseLeave={hideTip}
                    onFocus={(e) => showTip('Delete checked lines', e.currentTarget)}
                    onBlur={hideTip}
                    onClick={() => setConfirmDeleteDone(true)}
                    aria-label="Delete done"
                    className="hud-key min-h-[28px] rounded-[2px] px-2 font-hud-data text-xs font-bold leading-none text-[#8E2F25]"
                  >
                    Delete done
                  </button>
                ) : (
                  <div className="flex items-center gap-1 rounded-[2px] border border-[#8E2F25] bg-[#EADBB8] px-1.5 py-0.5">
                    <span className="font-hud-data text-xs font-bold text-[#8E2F25]">
                      Delete done?
                    </span>
                    <button
                      type="button"
                      onMouseDown={keepSelectionOnMouseDown}
                      onClick={handleConfirmDeleteDone}
                      aria-label="Confirm delete done lines"
                      className="rounded-[2px] bg-[#8E2F25] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[#EADBB8]"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onMouseDown={keepSelectionOnMouseDown}
                      onClick={() => setConfirmDeleteDone(false)}
                      aria-label="Cancel delete done lines"
                      className="rounded-[2px] border border-[#2B2118] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[#2B2118]"
                    >
                      No
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {maxLinesWarning && (
            <span
              role="status"
              aria-label="Max 12 lines reached"
              className="rounded-[2px] border border-[#8E2F25]/70 bg-[#8E2F25]/12 px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[#8E2F25]"
            >
              Max 12 lines
            </span>
          )}
        </div>
      </div>

      {/* Custom Colour Paper Popover */}
      {isColorPopoverOpen && (
        <div
          ref={colorPopoverRef}
          role="dialog"
          aria-label="Custom text colour picker"
          style={{ left: `${popoverPos.left}px`, top: `${popoverPos.top}px` }}
          className="hud-paper-sheet hud-paper-curl fixed z-50 w-[min(17.5rem,calc(100vw-24px))] rounded-[4px] p-3"
        >
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
          />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1 top-1" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1 top-1" />

          <div className="relative space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-hud-heading text-xs text-[var(--hud-ink)]">
                Custom Text Colour
              </span>
              <span className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
                {previewColor}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={nativeColorInputRef}
                type="color"
                aria-label="Pick custom text colour"
                value={previewColor}
                onPointerDown={() => {
                  captureSelection();
                  pickerOpenRef.current = true;
                }}
                onFocus={() => {
                  pickerOpenRef.current = true;
                }}
                onChange={(e) => {
                  const norm = normalizeHexColor(e.target.value);
                  if (norm) {
                    setPreviewColor(norm);
                    setHexDraft(norm);
                    setHexError(null);
                  }
                }}
                onBlur={() => {
                  window.setTimeout(() => {
                    pickerOpenRef.current = false;
                  }, 120);
                }}
                className="h-9 w-10 shrink-0 cursor-pointer rounded-[2px] border border-[var(--hud-ink)] bg-[#EADBB8] p-0.5"
              />

              <input
                ref={hexInputRef}
                type="text"
                value={hexDraft}
                aria-label="Hex colour code"
                placeholder="#2B2118"
                maxLength={8}
                onChange={(e) => {
                  setHexDraft(e.target.value);
                  if (hexError) setHexError(null);
                }}
                onBlur={() => validateHexInput(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    validateHexInput(false);
                  }
                }}
                className="min-w-0 flex-1 rounded-[2px] border border-[var(--hud-ink)]/60 bg-[#EFE3C7] px-2 py-1.5 font-hud-data text-sm font-bold uppercase text-[var(--hud-ink)] focus:border-[var(--hud-ink)] focus:outline-none"
              />

              <button
                type="button"
                onMouseDown={keepSelectionOnMouseDown}
                onClick={() => validateHexInput(true)}
                aria-label="Apply custom colour"
                className="hud-key min-h-[34px] shrink-0 rounded-[2px] px-2.5 font-hud-heading text-xs leading-none"
              >
                Apply
              </button>
            </div>

            {hexError && (
              <p role="alert" className="font-hud-data text-xs font-bold text-[#8E2F25]">
                {hexError}
              </p>
            )}

            <div className="border-t border-dashed border-[var(--hud-paper-stitch)] pt-2">
              <div className="mb-1.5 font-hud-data text-xs font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
                My colours
              </div>
              {recentColors.length === 0 ? (
                <p className="font-hud-data text-xs text-[var(--hud-ink-soft)]">
                  Applied custom colours appear here.
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {recentColors.map((hex) => {
                    const active = !selColorState.isMixed && selColorState.color === hex;
                    return (
                      <button
                        key={hex}
                        type="button"
                        onMouseDown={keepSelectionOnMouseDown}
                        onMouseEnter={(e) => showTip(`My colour (${hex})`, e.currentTarget)}
                        onMouseLeave={hideTip}
                        onFocus={(e) => showTip(`My colour (${hex})`, e.currentTarget)}
                        onBlur={hideTip}
                        onClick={() => applyChosenColor(hex, true)}
                        aria-pressed={active}
                        aria-label={`Recent colour ${hex}`}
                        style={{ backgroundColor: hex }}
                        className={[
                          'h-6 w-6 rounded-full border transition-transform',
                          active
                            ? 'scale-110 border-2 border-[#2B2118] ring-2 ring-[#2B2118] ring-offset-1 ring-offset-[#D8C49A]'
                            : 'border-[#2B2118]/55 hover:scale-105',
                        ].join(' ')}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Sticky Note Editor Card */}
      <div
        style={{ backgroundColor: palette.paper }}
        className="w-[min(20.5rem,calc(100vw-24px))] rounded-[4px] border-2 border-[var(--hud-ink)] p-3 shadow-[0_14px_30px_rgba(0,0,0,0.62)]"
      >
        {/* Paper Colour Swatches */}
        <div
          role="radiogroup"
          aria-label="Sticky note colour"
          onMouseDown={keepSelectionOnMouseDown}
          className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--hud-ink)]/20 pb-2"
        >
          <div className="flex items-center gap-1.5">
            {NOTE_COLOR_ORDER.map((c) => {
              const swatch = NOTE_PALETTE[c];
              const selected = note.color === c;
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`${swatch.label} note colour`}
                  onMouseDown={keepSelectionOnMouseDown}
                  onClick={() => patchNote({ color: c })}
                  style={{ backgroundColor: swatch.paper }}
                  className={[
                    'h-6 w-6 rounded-full border transition-transform',
                    selected
                      ? 'scale-110 border-2 border-[var(--hud-ink)] ring-2 ring-[var(--hud-ink)]/30'
                      : 'border-[var(--hud-ink)]/50 hover:scale-105',
                  ].join(' ')}
                />
              );
            })}
          </div>

          <span className="font-hud-data text-xs font-bold text-[#2B2118]/75">
            {note.noteSize.toUpperCase()} · {fontCfg.shortLabel}
          </span>
        </div>

        {/* Scroll-synchronized [Gutter | ContentEditable] row */}
        <div className="relative flex min-h-[7.5rem] max-h-[12rem] items-stretch overflow-y-auto rounded-[2px] border border-[var(--hud-ink)]/30 bg-white/30 focus-within:border-[var(--hud-ink)]">
          {hasAnyListMarker && (
            <div
              aria-label="List and checkbox markers"
              className="relative w-7 shrink-0 select-none"
              style={{
                fontFamily: fontCfg.cssFamily,
                fontSize: `${previewFontPx}px`,
              }}
            >
              {draftBlocks.map((blk, i) => {
                if (blk.type === 'text') return null;
                const metric = gutterMetrics[i];
                const topPx = metric ? metric.top : 8 + i * previewFontPx * 1.35;
                const lineCol = getLineMarkerColor(i);
                const firstRowH = Math.round(previewFontPx * 1.35);

                if (blk.type === 'bullet') {
                  return (
                    <span
                      key={i}
                      aria-hidden="true"
                      style={{
                        top: `${topPx}px`,
                        height: `${firstRowH}px`,
                        color: lineCol,
                      }}
                      className="pointer-events-none absolute left-0 right-0 flex items-center justify-center font-bold leading-none"
                    >
                      •
                    </span>
                  );
                }

                if (blk.type === 'number') {
                  return (
                    <span
                      key={i}
                      aria-hidden="true"
                      style={{
                        top: `${topPx}px`,
                        height: `${firstRowH}px`,
                        color: lineCol,
                        fontSize: `${Math.max(12, Math.round(previewFontPx * 0.86))}px`,
                      }}
                      className="pointer-events-none absolute left-0 right-0 flex items-center justify-end pr-0.5 font-hud-data font-bold leading-none"
                    >
                      {numberLabels[i]}.
                    </span>
                  );
                }

                return (
                  <button
                    key={i}
                    type="button"
                    role="checkbox"
                    aria-checked={blk.checked}
                    aria-label={`Toggle checklist line ${i + 1}`}
                    style={{
                      top: `${topPx}px`,
                      height: `${firstRowH}px`,
                    }}
                    onMouseDown={(e) => {
                      captureSelection();
                      e.preventDefault();
                    }}
                    onClick={() => handleToggleGutterCheck(i, true)}
                    onKeyDown={(e) => {
                      if (e.key === ' ') {
                        e.preventDefault();
                        handleToggleGutterCheck(i, false);
                      }
                    }}
                    className="absolute left-0 right-0 flex cursor-pointer items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2B2118]"
                  >
                    <span
                      style={{
                        borderColor: lineCol,
                        opacity: blk.checked ? 0.65 : 1,
                      }}
                      className="flex h-4 w-4 items-center justify-center rounded-[2px] border-[1.75px] bg-white/45"
                    >
                      {blk.checked && (
                        <Check
                          style={{ color: lineCol }}
                          className="h-3 w-3 stroke-[3]"
                        />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Uncontrolled custom contentEditable textbox */}
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="Sticky note text"
            spellCheck={false}
            data-empty={draftText.length === 0 ? 'true' : 'false'}
            data-placeholder="Write investigation note..."
            onKeyUp={() => captureSelection()}
            onMouseUp={() => captureSelection()}
            onKeyDown={(e) => {
              const el = editorRef.current;
              if (!el || isComposingRef.current || e.nativeEvent.isComposing) return;

              if (e.key === 'Enter') {
                e.preventDefault();
                const sel =
                  getPlainTextSelectionOffsets(el) ??
                  savedSelectionRef.current ?? {
                    start: draftTextRef.current.length,
                    end: draftTextRef.current.length,
                  };
                const res = applyEnterKey(
                  draftTextRef.current,
                  draftBlocksRef.current,
                  draftRunsRef.current,
                  sel.start,
                  sel.end,
                  note.textColor
                );
                if (res.blockedMaxLines) {
                  setMaxLinesWarning(true);
                  return;
                }
                setMaxLinesWarning(false);
                commitEditorState(
                  res.text,
                  res.blocks,
                  res.runs,
                  { start: res.caret, end: res.caret },
                  true
                );
                return;
              }

              if (e.key === 'Backspace') {
                const sel = getPlainTextSelectionOffsets(el);
                if (sel && sel.start === sel.end) {
                  const res = applyBackspaceAtLineStart(
                    draftTextRef.current,
                    draftBlocksRef.current,
                    draftRunsRef.current,
                    sel.start,
                    sel.end,
                    note.textColor
                  );
                  if (res.handled) {
                    e.preventDefault();
                    commitEditorState(
                      res.text,
                      res.blocks,
                      res.runs,
                      { start: res.caret, end: res.caret },
                      true
                    );
                  }
                }
              }
            }}
            onBeforeInput={(e) => {
              if (isComposingRef.current) return;
              const inputEvt = e.nativeEvent as InputEvent;
              const inputType = inputEvt.inputType;
              const el = editorRef.current;
              if (!el) return;

              justTypedSpaceRef.current =
                inputType === 'insertText' && inputEvt.data === ' ';

              if (inputType === 'insertLineBreak' || inputType === 'insertParagraph') {
                e.preventDefault();
                const sel =
                  getPlainTextSelectionOffsets(el) ??
                  savedSelectionRef.current ?? {
                    start: draftTextRef.current.length,
                    end: draftTextRef.current.length,
                  };
                const res = applyEnterKey(
                  draftTextRef.current,
                  draftBlocksRef.current,
                  draftRunsRef.current,
                  sel.start,
                  sel.end,
                  note.textColor
                );
                if (res.blockedMaxLines) {
                  setMaxLinesWarning(true);
                  return;
                }
                commitEditorState(
                  res.text,
                  res.blocks,
                  res.runs,
                  { start: res.caret, end: res.caret },
                  true
                );
                return;
              }

              if (inputType === 'insertText' || inputType === 'insertReplacementText') {
                const curText = draftTextRef.current;
                const sel =
                  getPlainTextSelectionOffsets(el) ??
                  savedSelectionRef.current ?? {
                    start: curText.length,
                    end: curText.length,
                  };
                const selectedLen = Math.max(0, sel.end - sel.start);
                const remaining = MAX_NOTE_CHARS - (curText.length - selectedLen);
                const data = inputEvt.data ?? '';

                if (remaining <= 0) {
                  e.preventDefault();
                  justTypedSpaceRef.current = false;
                  return;
                }
                if (data.length > remaining) {
                  e.preventDefault();
                  justTypedSpaceRef.current = false;
                  insertPlainTextAtSelection(data.slice(0, remaining), 'edit');
                }
              }
            }}
            onCompositionStart={() => {
              isComposingRef.current = true;
              justTypedSpaceRef.current = false;
            }}
            onCompositionEnd={() => {
              isComposingRef.current = false;
              syncFromEditorDom(true, false);
            }}
            onInput={() => {
              if (isComposingRef.current) return;
              const wasSpace = justTypedSpaceRef.current;
              justTypedSpaceRef.current = false;
              syncFromEditorDom(true, wasSpace);
            }}
            onPaste={(e) => {
              e.preventDefault();
              justTypedSpaceRef.current = false;
              const plain = (e.clipboardData?.getData('text/plain') ?? '').replace(
                /\r/g,
                ''
              );
              insertPlainTextAtSelection(plain, 'paste');
            }}
            onDrop={(e) => {
              e.preventDefault();
            }}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDragStart={(e) => {
              e.preventDefault();
            }}
            style={{
              color: displayDefaultColor,
              fontFamily: fontCfg.cssFamily,
              fontWeight: effStyle.weight,
              fontStyle: effStyle.style,
              fontSize: `${previewFontPx}px`,
            }}
            className="note-editable relative min-w-0 flex-1 p-2 leading-snug"
          />
        </div>

        {/* Footer: counter, "text reduced" badge, and Done button */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-hud-data text-xs font-bold text-[#2B2118]/75">
              {draftText.length} / {MAX_NOTE_CHARS}
            </span>
            {textLayout.reduced && (
              <span
                role="status"
                className="rounded-[2px] border border-[#8E2F25]/65 bg-[#8E2F25]/12 px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[#8E2F25]"
              >
                text reduced
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              const { text, nextDefault, nextRuns, nextBlocks } =
                resolveCommitPayload(note.textColor);
              finishEditing(note.id, text, nextDefault, nextRuns, nextBlocks);
            }}
            className="hud-key flex min-h-[34px] items-center gap-1 rounded-[2px] px-3 py-1 font-hud-heading text-xs leading-none"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Done</span>
          </button>
        </div>
      </div>
    </div>
  );
}
