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
  getNoteDimensions,
} from '../../types/note';
import {
  countVisualLinesPerBlock,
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
import {
  NOTE_CANVAS_SIZE,
  bumpLayoutFontCacheVersion,
  getCachedNoteTextLayout,
} from '../../utils/noteTextLayout';
import {
  ensureNoteFontLoaded,
  renderNotePreviewToCanvas,
} from '../../utils/noteTextures';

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

type EditorZoomLevel = 1 | 1.5 | 2;
const EDITOR_ZOOM_LEVELS: EditorZoomLevel[] = [1, 1.5, 2];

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
  const [debouncedText, setDebouncedText] = useState('');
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
  const [editorZoom, setEditorZoom] = useState<EditorZoomLevel>(1);
  const [fontReadyTick, setFontReadyTick] = useState(0);
  const [extraWidthTolerance, setExtraWidthTolerance] = useState(false);
  const [viewportBox, setViewportBox] = useState<{
    width: number;
    height: number;
    left: number;
    top: number;
  }>({ width: 1280, height: 800, left: 0, top: 0 });
  const [barHeight, setBarHeight] = useState(88);
  const [stripHeight, setStripHeight] = useState(48);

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
  const formattingBarRef = useRef<HTMLDivElement>(null);
  const controlStripRef = useRef<HTMLDivElement>(null);
  const colorPopoverRef = useRef<HTMLDivElement>(null);
  const customSwatchBtnRef = useRef<HTMLButtonElement>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);
  const nativeColorInputRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const measureCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const parityWarnedRef = useRef(false);

  // Refs synced immediately for imperative handlers
  const draftTextRef = useRef('');
  const draftRunsRef = useRef<ColorRun[]>([]);
  const draftBlocksRef = useRef<NoteBlock[]>([createDefaultBlock()]);
  const defaultColorRef = useRef('#2B2118');
  const noteAlignRef = useRef<'left' | 'center' | 'right'>('left');
  const lineIndentsRef = useRef<number[]>([]);
  const isComposingRef = useRef(false);
  const justTypedSpaceRef = useRef(false);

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

  // Sync draft state on entering edit mode for a note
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
    parityWarnedRef.current = false;

    setDraftText(initialText);
    setDebouncedText(initialText);
    setDraftRuns(initialRuns);
    setDraftBlocks(initialBlocks);
    setMaxLinesWarning(false);
    setExtraWidthTolerance(false);
    setEditorZoom(1);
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
          note.align,
          lineIndentsRef.current
        );
        el.focus();
        restorePlainTextSelectionOffsets(el, initialText.length, initialText.length);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [note?.id]);

  // Debounce typing text updates to ~80ms before running layout cache & preview redraw
  useEffect(() => {
    if (!note) return;
    if (draftText === debouncedText) return;
    const timer = window.setTimeout(() => {
      setDebouncedText(draftText);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [draftText, debouncedText, note?.id]);

  // Ensure chosen webfont weight/style is loaded before computing layout metrics (avoids font flash)
  useEffect(() => {
    if (!note) return;
    let active = true;
    ensureNoteFontLoaded(note.fontFamily, note.bold, note.italic).then(() => {
      if (active) {
        bumpLayoutFontCacheVersion();
        setFontReadyTick((t) => t + 1);
      }
    });
    return () => {
      active = false;
    };
  }, [note?.fontFamily, note?.bold, note?.italic]);

  // Sync external colour/alignment updates
  useEffect(() => {
    if (!note) return;
    defaultColorRef.current = note.textColor;
    noteAlignRef.current = note.align;
    setPreviewColor(note.textColor);
    setHexDraft(note.textColor);
    setHexError(null);
  }, [note?.textColor, note?.align]);

  // Track viewport & visualViewport (375px keyboard awareness)
  useLayoutEffect(() => {
    if (!note) return;

    const updateBounds = () => {
      const vv = window.visualViewport;
      setViewportBox({
        width: vv ? vv.width : window.innerWidth,
        height: vv ? vv.height : window.innerHeight,
        left: vv ? vv.offsetLeft : 0,
        top: vv ? vv.offsetTop : 0,
      });
      if (formattingBarRef.current) {
        setBarHeight(formattingBarRef.current.offsetHeight);
      }
      if (controlStripRef.current) {
        setStripHeight(controlStripRef.current.offsetHeight);
      }
    };

    updateBounds();
    window.addEventListener('resize', updateBounds);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateBounds);
    vv?.addEventListener('scroll', updateBounds);
    return () => {
      window.removeEventListener('resize', updateBounds);
      vv?.removeEventListener('resize', updateBounds);
      vv?.removeEventListener('scroll', updateBounds);
    };
  }, [note?.id, confirmDelete, confirmDeleteDone, draftBlocks.length]);

  // Track live cursor/selection inside editor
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

  // Position custom colour popover near Custom swatch and clamp cleanly
  useLayoutEffect(() => {
    if (!isColorPopoverOpen) return;

    const placePopover = () => {
      const pop = colorPopoverRef.current;
      const btn = customSwatchBtnRef.current;
      const popW = pop ? pop.offsetWidth : 260;
      const popH = pop ? pop.offsetHeight : 220;
      const margin = 12;

      const rect = btn?.getBoundingClientRect();
      const idealLeft = rect
        ? rect.left + rect.width / 2 - popW / 2
        : viewportBox.left + viewportBox.width / 2 - popW / 2;
      const idealTop = rect ? rect.bottom + 8 : viewportBox.top + 56;

      setPopoverPos({
        left: Math.max(
          viewportBox.left + margin,
          Math.min(viewportBox.left + viewportBox.width - popW - margin, idealLeft)
        ),
        top: Math.max(
          viewportBox.top + margin,
          Math.min(viewportBox.top + viewportBox.height - popH - margin, idealTop)
        ),
      });
    };

    placePopover();
    window.addEventListener('resize', placePopover);
    return () => window.removeEventListener('resize', placePopover);
  }, [isColorPopoverOpen, recentColors.length, hexError, viewportBox]);

  // Helper returning committed (defaultColor, runs, blocks)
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

  // Native colour picker focus/blur guard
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

  // Escape hierarchy: (1) picker, (2) colour popover, (3) finish editing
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
            noteAlignRef.current,
            lineIndentsRef.current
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

  // Outside-click handler (all editor chrome + 3D note itself treated as INSIDE)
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

  // Determine exact square card size fitting viewport (including 375px mobile keyboard)
  const baseDesktopCardPx = note
    ? note.noteSize === 'small'
      ? 304
      : note.noteSize === 'large'
        ? 360
        : 336
    : 336;
  const maxFitCardPx = Math.max(
    150,
    Math.min(
      viewportBox.width - 24,
      viewportBox.height - 24 - barHeight - stripHeight - 16
    )
  );
  const zoom150Fits = baseDesktopCardPx * 1.5 <= maxFitCardPx;
  const zoom200Fits = baseDesktopCardPx * 2.0 <= maxFitCardPx;
  const activeZoom: EditorZoomLevel =
    editorZoom === 2 && zoom200Fits
      ? 2
      : editorZoom >= 1.5 && zoom150Fits
        ? 1.5
        : 1;
  const cardPx = Math.round(
    Math.min(maxFitCardPx, baseDesktopCardPx * activeZoom)
  );

  // Live preview values for colour popover drag
  const activePopoverSel = isColorPopoverOpen ? popoverSelectionRef.current : null;
  const previewIsDefault =
    isColorPopoverOpen && (!activePopoverSel || activePopoverSel.end <= activePopoverSel.start);
  const displayDefaultColor = previewIsDefault
    ? previewColor
    : note?.textColor ?? '#2B2118';
  const displayRuns = useMemo(() => {
    if (!note) return draftRuns;
    if (
      isColorPopoverOpen &&
      activePopoverSel &&
      activePopoverSel.end > activePopoverSel.start
    ) {
      return applyColorToRange(
        draftRuns,
        activePopoverSel.start,
        activePopoverSel.end,
        previewColor,
        draftText.length,
        note.textColor
      );
    }
    return draftRuns;
  }, [
    note,
    isColorPopoverOpen,
    activePopoverSel,
    previewColor,
    draftRuns,
    draftText.length,
  ]);

  // Preview range colour spans during picker drag without touching 3D cache
  useEffect(() => {
    if (!note || !isColorPopoverOpen) return;
    const popSel = popoverSelectionRef.current;
    if (!popSel || popSel.end <= popSel.start) return;
    const el = editorRef.current;
    if (!el) return;

    renderRunsIntoEditor(
      el,
      draftTextRef.current,
      displayRuns,
      note.textColor,
      draftBlocksRef.current,
      note.align,
      lineIndentsRef.current
    );
    if (document.activeElement === el) {
      restorePlainTextSelectionOffsets(el, popSel.start, popSel.end);
    }
  }, [isColorPopoverOpen, displayRuns, note?.id, note?.textColor, note?.align]);

  // Shared, cached 1024px layout result recomputed via 80ms typing debounce
  const textLayout = useMemo(() => {
    if (!note) {
      return {
        fontSizePx: 44,
        targetSizePx: 44,
        canvasSize: NOTE_CANVAS_SIZE,
        lines: [],
        reduced: false,
        padX: 52,
        topY: 154,
        bottomPad: 72,
        maxWidth: 920,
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

    return getCachedNoteTextLayout({
      text: debouncedText,
      textSize: note.textSize,
      noteSize: note.noteSize,
      fontFamily: note.fontFamily,
      bold: eff.effectiveBold,
      italic: eff.effectiveItalic,
      align: note.align,
      runs: draftRuns,
      blocks: draftBlocks,
      textColor: note.textColor,
      canvasSize: NOTE_CANVAS_SIZE,
      measureWidth: (segment, px) => {
        const ctx = measureCtxRef.current;
        if (!ctx) return segment.length * px * 0.48;
        ctx.font = `${eff.style} ${eff.weight} ${px}px ${fontCfg.cssFamily}`;
        return ctx.measureText(segment).width;
      },
    });
  }, [
    debouncedText,
    draftRuns,
    draftBlocks,
    note?.textColor,
    note?.textSize,
    note?.noteSize,
    note?.fontFamily,
    note?.bold,
    note?.italic,
    note?.align,
    fontReadyTick,
  ]);

  // Single uniform scale mapping 1024px board layout -> WYSIWYG card pixels
  const cardScale = cardPx / textLayout.canvasSize;
  const logicalLineCount = draftBlocks.length;

  // Map per-logical-line canvas indentPx -> exact CSS pixel paddingLeft for [data-beboard-line]
  const lineIndentsScaled = useMemo(() => {
    const out = new Array<number>(logicalLineCount).fill(0);
    for (const wl of textLayout.lines) {
      if (wl.lineIndex >= 0 && wl.lineIndex < logicalLineCount && wl.isFirstWrappedLine) {
        out[wl.lineIndex] = wl.indentPx * cardScale;
      }
    }
    return out;
  }, [textLayout.lines, logicalLineCount, cardScale]);
  lineIndentsRef.current = lineIndentsScaled;

  // Apply scaled alignment, opacity, strikethrough & marker indent directly onto existing DOM rows
  // without rewriting innerHTML (preserves browser Ctrl+Z undo stack cleanly).
  useLayoutEffect(() => {
    if (!note) return;
    const el = editorRef.current;
    if (!el) return;

    const blocks = draftBlocksRef.current;
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i] as HTMLElement;
      const block = blocks[i];
      if (!child || !child.hasAttribute('data-beboard-line')) continue;
      const checked = block?.type === 'check' && block.checked;
      child.style.textAlign = !block || block.type === 'text' ? note.align : 'left';
      child.style.opacity = checked ? '0.55' : '1';
      child.style.textDecoration = checked ? 'line-through' : 'none';
      child.style.paddingLeft = `${lineIndentsScaled[i] ?? 0}px`;
    }
  }, [note?.id, note?.align, draftBlocks, lineIndentsScaled]);

  // Measure [data-beboard-line] vertical offsets for gutter markers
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
    textLayout.fontSizePx,
    cardPx,
    note?.fontFamily,
    note?.textSize,
    note?.noteSize,
    note?.bold,
    note?.italic,
    note?.align,
    extraWidthTolerance,
  ]);

  // Dev-only line-break parity check using Range.getClientRects() per logical block
  useEffect(() => {
    if (!note || !import.meta.env?.DEV) return;
    if (draftText !== debouncedText) return;
    const el = editorRef.current;
    if (!el) return;

    const id = window.requestAnimationFrame(() => {
      const domCounts = countVisualLinesPerBlock(el);
      const layoutCounts = new Array<number>(draftBlocks.length).fill(0);
      for (const wl of textLayout.lines) {
        if (wl.lineIndex >= 0 && wl.lineIndex < layoutCounts.length) {
          layoutCounts[wl.lineIndex] += 1;
        }
      }

      const hasEarlierWrap = domCounts.some(
        (domCnt, idx) => layoutCounts[idx] > 0 && domCnt > layoutCounts[idx]
      );
      if (hasEarlierWrap && !extraWidthTolerance) {
        if (!parityWarnedRef.current) {
          parityWarnedRef.current = true;
          console.warn(
            '[BeBoard WYSIWYG] Editor DOM wrapped earlier than 3D canvas layout; widening editor text tolerance by 1.5%.'
          );
        }
        setExtraWidthTolerance(true);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [
    note?.id,
    draftText,
    debouncedText,
    draftBlocks.length,
    textLayout.lines,
    cardPx,
    extraWidthTolerance,
  ]);

  // Render desktop "Board preview" thumbnail onto single reused canvas (never touches 3D texture cache)
  const boardScreenWidthPx = useMemo(() => {
    if (!note || !projectWorldToScreen) return 140;
    const dims = getNoteDimensions(note.noteSize);
    const leftPt = projectWorldToScreen(note.x - dims.width / 2, note.y);
    const rightPt = projectWorldToScreen(note.x + dims.width / 2, note.y);
    if (!leftPt || !rightPt) return 140;
    return Math.max(24, Math.round(Math.hypot(rightPt.x - leftPt.x, rightPt.y - leftPt.y)));
  }, [note?.x, note?.y, note?.noteSize, projectWorldToScreen, viewportBox]);

  const showBoardPreview =
    Boolean(note) && viewportBox.width >= cardPx + 220 && viewportBox.width >= 768;

  useEffect(() => {
    if (!note || !showBoardPreview) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;

    renderNotePreviewToCanvas(canvas, {
      text: debouncedText,
      color: note.color,
      fontFamily: note.fontFamily,
      textSize: note.textSize,
      bold: note.bold,
      italic: note.italic,
      textColor: displayDefaultColor,
      runs: displayRuns,
      blocks: draftBlocks,
      align: note.align,
      noteSize: note.noteSize,
      canvasSize: 512,
    });
  }, [
    note,
    showBoardPreview,
    debouncedText,
    note?.color,
    note?.fontFamily,
    note?.textSize,
    note?.bold,
    note?.italic,
    displayDefaultColor,
    displayRuns,
    draftBlocks,
    note?.align,
    note?.noteSize,
    fontReadyTick,
  ]);

  // Helper to commit editor mutations cleanly (updating debouncedText immediately when DOM rewritten)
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

      if (rewriteDom) {
        setDebouncedText(nextText);
      }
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
          noteAlignRef.current,
          lineIndentsRef.current
        );
        restorePlainTextSelectionOffsets(el, caretRange.start, caretRange.end);
      }
      savedSelectionRef.current = caretRange;
      setSelectionRange(caretRange);
    },
    []
  );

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

  if (!note) return null;

  const palette = NOTE_PALETTE[note.color];
  const fontCfg = NOTE_FONTS[note.fontFamily];
  const effStyle = getEffectiveFontStyle(note.fontFamily, note.bold, note.italic);

  const noteWidthWorld = getNoteDimensions(note.noteSize).width;
  const physicalScale = getNoteDimensions('medium').width / noteWidthWorld;
  const bandScaleFactor = Math.min(1.15, Math.max(0.85, physicalScale));
  const resScale = textLayout.canvasSize / 512;

  const bandHeightPx = Math.round(84 * bandScaleFactor * resScale * cardScale);
  const padXPx = textLayout.padX * cardScale;
  const padRightPx = extraWidthTolerance
    ? Math.max(6, padXPx - cardPx * 0.015)
    : padXPx;
  const topYPx = textLayout.topY * cardScale;
  const bottomPadPx = textLayout.bottomPad * cardScale;
  const scaledFontPx = textLayout.fontSizePx * cardScale;
  const scaledLineHeightPx = scaledFontPx * 1.18;

  const hasSelection = selectionRange.end > selectionRange.start;
  const selColorState = getSelectionColorState(
    displayRuns,
    selectionRange.start,
    selectionRange.end,
    draftText.length,
    displayDefaultColor
  );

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
  const lineRanges = getLineRanges(draftText);

  const getLineMarkerColor = (lineIdx: number): string => {
    const startOffset = lineRanges[lineIdx]?.start ?? 0;
    const hitRun = displayRuns.find(
      (r) => startOffset >= r.start && startOffset < r.end
    );
    return hitRun ? hitRun.color : displayDefaultColor;
  };

  const patchNote = (patch: Parameters<typeof updateNote>[1]) => {
    const currentBounds = useBoardStore.getState().bounds;
    setDebouncedText(draftTextRef.current);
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
        note.align,
        lineIndentsRef.current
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

    setDebouncedText(text);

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
          note.align,
          lineIndentsRef.current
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
        note.align,
        lineIndentsRef.current
      );
    }

    if (fromCustomSource) {
      applyCustomTextColor(note.id, norm);
    }
    updateNote(
      note.id,
      { text, textColor: norm, runs: nextRuns, blocks: draftBlocksRef.current },
      currentBounds
    );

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
        note.align,
        lineIndentsRef.current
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

  const badgeFontSizePx = Math.max(
    11,
    Math.round(18 * bandScaleFactor * resScale * cardScale)
  );
  const badgeTopPx = Math.round(22 * bandScaleFactor * resScale * cardScale);
  const previewThumbWidth = Math.max(56, Math.min(164, boardScreenWidthPx));

  return (
    <div
      ref={wrapperRef}
      role="dialog"
      aria-label="Edit sticky note WYSIWYG"
      style={{
        left: `${viewportBox.left}px`,
        top: `${viewportBox.top}px`,
        width: `${viewportBox.width}px`,
        height: `${viewportBox.height}px`,
      }}
      className="pointer-events-none fixed z-40 flex flex-col items-center justify-center p-3"
    >
      {/* Floating paper tooltip for formatting bar & strip controls */}
      {tooltip && (
        <div
          role="tooltip"
          style={{
            left: `${Math.max(12, Math.min(viewportBox.width - 220, tooltip.anchorRect.left))}px`,
            top: `${Math.max(8, tooltip.anchorRect.top - 32)}px`,
          }}
          className="pointer-events-none fixed z-50 whitespace-nowrap rounded-[3px] border border-[var(--hud-paper-border)] bg-[var(--hud-active-bg)] px-2 py-1 font-hud-data text-xs font-semibold text-[var(--hud-active-fg)] shadow-[0_4px_10px_rgba(0,0,0,0.55)]"
        >
          {tooltip.text}
        </div>
      )}

      {/* Custom Colour Paper Popover */}
      {isColorPopoverOpen && (
        <div
          ref={colorPopoverRef}
          role="dialog"
          aria-label="Custom text colour picker"
          style={{ left: `${popoverPos.left}px`, top: `${popoverPos.top}px` }}
          className="hud-paper-sheet hud-paper-curl pointer-events-auto fixed z-50 w-[min(17.5rem,calc(100vw-24px))] rounded-[4px] p-3"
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
                className="h-9 w-10 shrink-0 cursor-pointer rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-0.5"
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
                className="min-w-0 flex-1 rounded-[2px] border border-[var(--hud-ink)]/60 bg-[var(--hud-input-bg)] px-2 py-1.5 font-hud-data text-sm font-bold uppercase text-[var(--hud-ink)] focus:border-[var(--hud-ink)] focus:outline-none"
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
              <p role="alert" className="font-hud-data text-xs font-bold text-[var(--hud-red)]">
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
                            ? 'scale-110 border-2 border-[var(--hud-ink)] ring-2 ring-[var(--hud-focus-ring)] ring-offset-1 ring-offset-[var(--hud-paper)]'
                            : 'border-[var(--hud-ink)]/55 hover:scale-105',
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

      {/* Docked Formatting Bar -> WYSIWYG Square Note Card (+ optional desktop Board Preview) -> Slim Bottom Strip */}
      <div className="pointer-events-auto flex max-w-full flex-col items-center gap-2">
        {/* Compact Paper Formatting Bar attached cleanly above the note */}
        <div
          ref={formattingBarRef}
          role="toolbar"
          aria-label="Sticky note formatting"
          onMouseDown={keepSelectionOnMouseDown}
          className="hud-paper-sheet hud-paper-curl relative max-h-[min(32vh,calc(100vh-230px))] w-[min(41rem,calc(100vw-24px))] overflow-y-auto rounded-[4px] px-2.5 py-2"
        >
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
          />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1 top-1" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1 top-1" />

          <div className="relative flex flex-wrap items-center gap-x-2 gap-y-1.5">
            {/* Text Size */}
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
                  className="hud-key min-h-[28px] min-w-[26px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
                >
                  {sz.label}
                </button>
              ))}
            </div>

            <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

            {/* Font */}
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
                    className="hud-key min-h-[28px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
                  >
                    {cfg.shortLabel}
                  </button>
                );
              })}
            </div>

            <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

            {/* Bold & Italic */}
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
                className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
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
                className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
            </div>

            <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

            {/* Lists */}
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
                className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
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
                className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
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
                className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
              >
                <CheckSquare className="h-3.5 w-3.5" />
              </button>
            </div>

            <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

            {/* Alignment */}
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
                    className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>

            <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

            {/* Note Size */}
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
                    className="hud-key min-h-[28px] min-w-[26px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

            {/* Text Colour */}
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
                      'h-[22px] w-[22px] rounded-full border transition-transform',
                      active
                        ? 'scale-110 border-2 border-[var(--hud-ink)] ring-2 ring-[var(--hud-focus-ring)] ring-offset-1 ring-offset-[var(--hud-paper)]'
                        : 'border-[var(--hud-ink)]/55 hover:scale-105',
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
                  'relative flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-transform',
                  isSingleCustomActive || isColorPopoverOpen
                    ? 'scale-110 border-2 border-[var(--hud-ink)] ring-2 ring-[var(--hud-focus-ring)] ring-offset-1 ring-offset-[var(--hud-paper)]'
                    : 'border-[var(--hud-ink)]/65 hover:scale-105',
                ].join(' ')}
              >
                <Pipette
                  className={[
                    'h-3 w-3',
                    isSingleCustomActive &&
                    selColorState.color &&
                    getContrastRatio('#FFFFFF', selColorState.color) > 3
                      ? 'text-white'
                      : 'text-[var(--hud-ink)] drop-shadow-[0_0_2px_rgba(255,255,255,0.85)]',
                  ].join(' ')}
                />
              </button>

              {selColorState.isMixed && (
                <span
                  role="status"
                  aria-label="Selection contains mixed text colours"
                  className="rounded-[2px] border border-[var(--hud-ink)]/60 bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[var(--hud-ink)]"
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
                  className="ml-0.5 inline-flex items-center gap-1 rounded-[2px] border border-[var(--hud-red)]/70 bg-[var(--hud-red)]/12 px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[var(--hud-red)]"
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>Low contrast</span>
                </span>
              )}
            </div>

            <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

            {/* Duplicate & Delete */}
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
                className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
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
                  className="hud-key flex h-[28px] w-[28px] items-center justify-center rounded-[2px]"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--hud-red)]" />
                </button>
              ) : (
                <div className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-key-bg)] px-1.5 py-0.5">
                  <span className="font-hud-data text-xs font-bold text-[var(--hud-red)]">
                    Delete?
                  </span>
                  <button
                    type="button"
                    onMouseDown={keepSelectionOnMouseDown}
                    onClick={() => deleteNote(note.id)}
                    aria-label="Confirm delete note"
                    className="rounded-[2px] bg-[var(--hud-red)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-red-fg)]"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onMouseDown={keepSelectionOnMouseDown}
                    onClick={() => setConfirmDelete(false)}
                    aria-label="Cancel delete note"
                    className="rounded-[2px] border border-[var(--hud-ink)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)]"
                  >
                    No
                  </button>
                </div>
              )}
            </div>

            {/* Checklist actions */}
            {progress.total > 0 && (
              <>
                <span aria-hidden="true" className="h-4 w-[1.5px] bg-[var(--hud-paper-stitch)]" />
                <div className="flex flex-wrap items-center gap-1" aria-label="Checklist actions">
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
                    className="hud-key min-h-[26px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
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
                      className="hud-key min-h-[26px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none text-[var(--hud-red)]"
                    >
                      Delete done
                    </button>
                  ) : (
                    <div className="flex items-center gap-1 rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-key-bg)] px-1.5 py-0.5">
                      <span className="font-hud-data text-xs font-bold text-[var(--hud-red)]">
                        Delete done?
                      </span>
                      <button
                        type="button"
                        onMouseDown={keepSelectionOnMouseDown}
                        onClick={handleConfirmDeleteDone}
                        aria-label="Confirm delete done lines"
                        className="rounded-[2px] bg-[var(--hud-red)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-red-fg)]"
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        onMouseDown={keepSelectionOnMouseDown}
                        onClick={() => setConfirmDeleteDone(false)}
                        aria-label="Cancel delete done lines"
                        className="rounded-[2px] border border-[var(--hud-ink)] px-1.5 py-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink)]"
                      >
                        No
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Center row: Pure WYSIWYG Physical Note Card + Desktop Board Preview */}
        <div className="flex items-center gap-4">
          {/* Pure Physical Note Surface (no form borders, no rotation while editing) */}
          <div
            style={{
              width: `${cardPx}px`,
              height: `${cardPx}px`,
              backgroundColor: palette.paper,
            }}
            className="relative overflow-hidden rounded-[2px] shadow-[0_18px_38px_rgba(0,0,0,0.62),0_4px_10px_rgba(0,0,0,0.35)]"
          >
            {/* Adhesive top band matching 3D paper */}
            <div
              aria-hidden="true"
              style={{
                height: `${bandHeightPx}px`,
                background: `linear-gradient(180deg, ${palette.paperTop} 0%, ${palette.paper} 100%)`,
              }}
              className="pointer-events-none absolute inset-x-0 top-0"
            />

            {/* Subtle paper fibers + bottom-right curl shade matching 3D note */}
            <div
              aria-hidden="true"
              style={{
                backgroundImage:
                  'radial-gradient(rgba(43,33,24,0.03) 1px, transparent 0)',
                backgroundSize: '9px 9px',
              }}
              className="pointer-events-none absolute inset-0"
            />
            <div
              aria-hidden="true"
              style={{
                background:
                  'linear-gradient(135deg, transparent 74%, rgba(43,33,24,0.11) 100%)',
              }}
              className="pointer-events-none absolute inset-0"
            />

            {/* Visual push-pin head at top center (non-interactive) */}
            <div
              aria-hidden="true"
              style={{
                top: `${Math.max(8, Math.round(bandHeightPx * 0.28))}px`,
                backgroundColor: palette.pin,
              }}
              className="pointer-events-none absolute left-1/2 h-4 w-4 -translate-x-1/2 rounded-full border border-black/35 shadow-[0_3px_5px_rgba(0,0,0,0.45),inset_0_2px_2px_rgba(255,255,255,0.35)]"
            />

            {/* Top-right checklist progress badge inside top band */}
            {progress.total > 0 && (
              <div
                aria-label={`Checklist progress ${progress.done} of ${progress.total} done`}
                style={{
                  right: `${padXPx}px`,
                  top: `${badgeTopPx}px`,
                  fontSize: `${badgeFontSizePx}px`,
                }}
                className="pointer-events-none absolute rounded-[3px] border border-[var(--hud-ink)]/45 bg-white/55 px-1.5 py-0.5 font-hud-data font-bold leading-none text-[var(--hud-ink)]"
              >
                {progress.done}/{progress.total}
              </div>
            )}

            {/* Text & Gutter area sitting directly on the paper with exact 3D canvas margins */}
            <div
              style={{
                paddingTop: `${topYPx}px`,
                paddingRight: `${padRightPx}px`,
                paddingBottom: `${bottomPadPx}px`,
                paddingLeft: `${padXPx}px`,
              }}
              className="relative h-full w-full overflow-y-auto"
            >
              <div className="relative w-full">
                {/* List & Checkbox Gutter Overlay synced to each [data-beboard-line] offsetTop */}
                <div
                  aria-label="List and checkbox markers"
                  style={{
                    fontFamily: fontCfg.cssFamily,
                    fontSize: `${scaledFontPx}px`,
                    lineHeight: `${scaledLineHeightPx}px`,
                  }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-full select-none"
                >
                  {draftBlocks.map((blk, i) => {
                    if (blk.type === 'text') return null;
                    const metric = gutterMetrics[i];
                    const topPx = metric ? metric.top : i * scaledLineHeightPx;
                    const lineCol = getLineMarkerColor(i);
                    const rowIndent = Math.max(
                      scaledFontPx * 0.85,
                      lineIndentsScaled[i] || scaledFontPx * 1.05
                    );

                    if (blk.type === 'bullet') {
                      const dotSize = Math.max(4, Math.round(scaledFontPx * 0.28));
                      return (
                        <span
                          key={i}
                          aria-hidden="true"
                          style={{
                            top: `${topPx}px`,
                            height: `${scaledLineHeightPx}px`,
                            width: `${rowIndent}px`,
                            opacity: 1,
                          }}
                          className="absolute left-0 flex items-center"
                        >
                          <span
                            style={{
                              width: `${dotSize}px`,
                              height: `${dotSize}px`,
                              marginLeft: `${Math.round(scaledFontPx * 0.14)}px`,
                              backgroundColor: lineCol,
                            }}
                            className="rounded-full"
                          />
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
                            height: `${scaledLineHeightPx}px`,
                            color: lineCol,
                            fontSize: `${scaledFontPx}px`,
                            lineHeight: `${scaledLineHeightPx}px`,
                          }}
                          className="absolute left-0 font-bold"
                        >
                          {numberLabels[i]}.
                        </span>
                      );
                    }

                    const boxSide = Math.max(10, Math.round(scaledFontPx * 0.56));
                    return (
                      <button
                        key={i}
                        type="button"
                        role="checkbox"
                        aria-checked={blk.checked}
                        aria-label={`Toggle checklist line ${i + 1}`}
                        style={{
                          top: `${topPx}px`,
                          height: `${scaledLineHeightPx}px`,
                          width: `${rowIndent}px`,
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
                        className="pointer-events-auto absolute left-0 flex cursor-pointer items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)]"
                      >
                        <span
                          style={{
                            width: `${boxSide}px`,
                            height: `${boxSide}px`,
                            marginLeft: `${Math.round(scaledFontPx * 0.08)}px`,
                            borderColor: lineCol,
                            opacity: blk.checked ? 0.55 : 1,
                          }}
                          className="flex items-center justify-center rounded-[1px] border-[1.75px]"
                        >
                          {blk.checked && (
                            <Check
                              style={{
                                width: `${Math.max(8, Math.round(boxSide * 0.78))}px`,
                                height: `${Math.max(8, Math.round(boxSide * 0.78))}px`,
                                color: lineCol,
                              }}
                              className="stroke-[3]"
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Uncontrolled custom contentEditable directly on paper */}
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

                    if (
                      inputType === 'insertLineBreak' ||
                      inputType === 'insertParagraph'
                    ) {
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

                    if (
                      inputType === 'insertText' ||
                      inputType === 'insertReplacementText'
                    ) {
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
                    const plain = (
                      e.clipboardData?.getData('text/plain') ?? ''
                    ).replace(/\r/g, '');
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
                  style={
                    {
                      color: displayDefaultColor,
                      fontFamily: fontCfg.cssFamily,
                      fontWeight: effStyle.weight,
                      fontStyle: effStyle.style,
                      fontSize: `${scaledFontPx}px`,
                      lineHeight: `${scaledLineHeightPx}px`,
                      '--placeholder-left': `${lineIndentsScaled[0] ?? 0}px`,
                    } as React.CSSProperties
                  }
                  className="note-editable relative min-h-[3.5em] w-full"
                />
              </div>
            </div>
          </div>

          {/* Desktop-only real-camera-scale "Board preview" thumbnail (single reused canvas) */}
          {showBoardPreview && (
            <aside
              aria-label="Board scale preview"
              className="hud-paper-sheet hud-paper-curl hidden w-[184px] shrink-0 flex-col items-center gap-1.5 rounded-[4px] p-2.5 md:flex"
            >
              <span
                aria-hidden="true"
                className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
              />
              <span className="relative font-hud-data text-xs font-bold uppercase tracking-wider text-[var(--hud-ink-soft)]">
                Board preview
              </span>
              <div className="relative flex h-[168px] w-[168px] items-center justify-center rounded-[2px] border border-[var(--hud-ink)]/25 bg-[#12261C]/90 p-1">
                <canvas
                  ref={previewCanvasRef}
                  width={512}
                  height={512}
                  style={{
                    width: `${previewThumbWidth}px`,
                    height: `${previewThumbWidth}px`,
                  }}
                  className="rounded-[1px] shadow-[0_3px_8px_rgba(0,0,0,0.45)]"
                />
              </div>
              <span className="relative font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
                {note.noteSize.toUpperCase()} · ~{boardScreenWidthPx}px on board
              </span>
            </aside>
          )}
        </div>

        {/* Slim Paper-HUD Control Strip moved OFF the sticky note paper */}
        <div
          ref={controlStripRef}
          className="hud-paper-sheet hud-paper-curl relative flex w-[min(36rem,calc(100vw-24px))] flex-wrap items-center justify-between gap-2 rounded-[4px] px-3 py-1.5"
        >
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
          />

          {/* Paper Colour Swatches */}
          <div
            role="radiogroup"
            aria-label="Sticky note colour"
            onMouseDown={keepSelectionOnMouseDown}
            className="relative flex items-center gap-1.5"
          >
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
                  onMouseEnter={(e) => showTip(`${swatch.label} paper`, e.currentTarget)}
                  onMouseLeave={hideTip}
                  onFocus={(e) => showTip(`${swatch.label} paper`, e.currentTarget)}
                  onBlur={hideTip}
                  onClick={() => patchNote({ color: c })}
                  style={{ backgroundColor: swatch.paper }}
                  className={[
                    'h-5 w-5 rounded-full border transition-transform',
                    selected
                      ? 'scale-110 border-2 border-[var(--hud-ink)] ring-2 ring-[var(--hud-ink)]/30'
                      : 'border-[var(--hud-ink)]/55 hover:scale-105',
                  ].join(' ')}
                />
              );
            })}
          </div>

          {/* Counters & Status Indicators */}
          <div className="relative flex flex-wrap items-center gap-1.5">
            <span className="font-hud-data text-xs font-bold text-[var(--hud-ink)]">
              {draftText.length} / {MAX_NOTE_CHARS}
            </span>
            <span className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
              {logicalLineCount}/{MAX_NOTE_LINES} lines
            </span>

            {textLayout.reduced && (
              <span
                role="status"
                className="rounded-[2px] border border-[var(--hud-red)]/65 bg-[var(--hud-red)]/12 px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[var(--hud-red)]"
              >
                text reduced
              </span>
            )}

            {maxLinesWarning && (
              <span
                role="status"
                aria-label="Max 12 lines reached"
                className="rounded-[2px] border border-[var(--hud-red)]/70 bg-[var(--hud-red)]/12 px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[var(--hud-red)]"
              >
                Max 12 lines
              </span>
            )}
          </div>

          {/* Editor Card Zoom (100%, 150%, 200% limited to viewport fit) + Done */}
          <div className="relative flex items-center gap-1.5">
            <div className="flex items-center gap-0.5" aria-label="Editor zoom">
              {EDITOR_ZOOM_LEVELS.map((z) => {
                const fits = z === 1 ? true : z === 1.5 ? zoom150Fits : zoom200Fits;
                const label = `${Math.round(z * 100)}%`;
                return (
                  <button
                    key={z}
                    type="button"
                    disabled={!fits}
                    onMouseDown={keepSelectionOnMouseDown}
                    onMouseEnter={(e) =>
                      showTip(
                        fits ? `Editor zoom ${label}` : `${label} too tall for screen`,
                        e.currentTarget
                      )
                    }
                    onMouseLeave={hideTip}
                    onFocus={(e) =>
                      showTip(
                        fits ? `Editor zoom ${label}` : `${label} too tall for screen`,
                        e.currentTarget
                      )
                    }
                    onBlur={hideTip}
                    onClick={() => {
                      setEditorZoom(z);
                      restoreEditorFocusAndSelection();
                    }}
                    aria-pressed={activeZoom === z}
                    aria-label={`Editor zoom ${label}`}
                    className="hud-key min-h-[28px] rounded-[2px] px-1.5 font-hud-data text-xs font-bold leading-none"
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                const { text, nextDefault, nextRuns, nextBlocks } =
                  resolveCommitPayload(note.textColor);
                finishEditing(note.id, text, nextDefault, nextRuns, nextBlocks);
              }}
              className="hud-key flex min-h-[30px] items-center gap-1 rounded-[2px] px-2.5 py-1 font-hud-heading text-xs leading-none"
            >
              <Check className="h-3.5 w-3.5" />
              <span>Done</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
