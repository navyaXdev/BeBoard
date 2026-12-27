import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Palette,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Square,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';
import { deleteBoardSelection } from '../../utils/groupOperations';
import { useViewerStore } from '../../store/useViewerStore';
import { LayerOrderButtons } from './LayerOrderButtons';
import {
  MAX_TEXTBOX_CHARS,
  MAX_TEXTBOX_LINES,
  TEXTBOX_BG_PRESETS,
  TEXTBOX_BORDER_COLOR_PRESETS,
  TEXTBOX_COLOR_PRESETS,
  TEXTBOX_DISPLAY_SIZE_MAX,
  TEXTBOX_DISPLAY_SIZE_MIN,
  TEXTBOX_FONT_OPTIONS,
  TEXTBOX_STROKE_PRESETS,
  TEXTBOX_TEXT_STYLES,
  type TextBoxAlign,
  type TextBoxBorderStyle,
  type TextBoxFontFamily,
  type TextBoxTextStyle,
  displaySizeToWorldFontSize,
  getTextBoxFontOption,
  getTextBoxStyleOption,
  isValidTextBoxFontFamily,
  isValidTextBoxTextStyle,
  resolveTextBoxFontFace,
  worldFontSizeToDisplaySize,
} from '../../types/textBox';

type CustomColorTarget = 'text' | 'stroke' | 'bg' | 'border' | null;

const CUSTOM_TARGET_LABELS: Record<Exclude<CustomColorTarget, null>, string> = {
  text: 'Custom Text Color',
  stroke: 'Custom Text Outline',
  bg: 'Custom Background',
  border: 'Custom Border Color',
};
import { normalizeHexColor } from '../../utils/noteColors';
import {
  applyTextBoxNewlineWithBlocks,
  getTextBoxChecklistProgress,
  getTextBoxLineRanges,
  getTextBoxTouchedLineIndices,
  normalizeTextBoxBlocks,
} from '../../utils/textBoxBlocks';
import { clampTextBoxText } from '../../utils/textBoxBounds';
import {
  getTextBoxSelectionOffsets,
  renderTextBoxStyledDom,
  restoreTextBoxSelectionOffsets,
  serializeTextBoxEditorElement,
} from '../../utils/textBoxEditorDom';
import { getTextBoxSelectionStyleState } from '../../utils/textBoxRuns';

/**
 * Computes responsive viewport screen rectangle for an inline board text box,
 * falling back safely to centered viewport placement if projector is unavailable.
 */
export function computeEditorOverlayRect(
  worldX: number,
  worldY: number,
  worldWidth: number,
  worldHeight: number,
  fontSizeWorld: number,
  projectWorldToScreen:
    | ((x: number, y: number) => { x: number; y: number } | null)
    | null,
  viewportW: number,
  viewportH: number
): {
  left: number;
  top: number;
  width: number;
  minHeight: number;
  fontPx: number;
} {
  const tl = projectWorldToScreen?.(worldX - worldWidth / 2, worldY + worldHeight / 2) ?? null;
  const br = projectWorldToScreen?.(worldX + worldWidth / 2, worldY - worldHeight / 2) ?? null;

  if (!tl || !br) {
    const fallbackW = Math.min(340, Math.max(140, viewportW - 32));
    return {
      left: Math.round((viewportW - fallbackW) / 2),
      top: Math.round(viewportH * 0.44),
      width: fallbackW,
      minHeight: 34,
      fontPx: 20,
    };
  }

  const rawWidth = Math.abs(br.x - tl.x);
  const rawHeight = Math.abs(br.y - tl.y);
  const ppu = worldHeight > 0.01 ? rawHeight / worldHeight : 64;
  const fontPx = Math.max(15, Math.min(64, Math.round(fontSizeWorld * ppu)));
  const width = Math.max(150, Math.min(viewportW - 24, Math.round(rawWidth + 20)));
  const minHeight = Math.max(
    Math.round(fontPx * 1.28 + 6),
    Math.round(rawHeight)
  );

  const left = Math.max(12, Math.min(viewportW - width - 12, Math.round(Math.min(tl.x, br.x))));
  const top = Math.max(12, Math.min(viewportH - minHeight - 12, Math.round(Math.min(tl.y, br.y))));

  return { left, top, width, minHeight, fontPx };
}

/**
 * Computes non-overlapping viewport placement for the transparent editor surface
 * and compact formatting toolbar centered closely around the live 3D board text box
 * so the 3D glyphs remain uncovered during typing and camera motion.
 */
export function computeFloatingStackPlacement(params: {
  boxRect: { left: number; top: number; width: number; minHeight: number; fontPx: number };
  toolbarW: number;
  toolbarH: number;
  editorActualH: number;
  isEditing: boolean;
  viewportW: number;
  viewportH: number;
}): {
  editorLeft: number;
  editorTop: number;
  editorWidth: number;
  editorMinHeight: number;
  editorMaxHeight: number;
  editorFontPx: number;
  toolbarLeft: number;
  toolbarTop: number;
} {
  const { boxRect, toolbarW, toolbarH, editorActualH, isEditing, viewportW, viewportH } = params;
  const safeMargin = 12;
  const bottomReserved = viewportW < 800 ? 116 : 92;

  const editorFontPx = Math.max(16, Math.min(34, boxRect.fontPx));
  const editorWidth = Math.max(
    240,
    Math.min(viewportW - safeMargin * 2, Math.max(boxRect.width + 24, 280))
  );
  const editorMaxHeight = Math.max(88, Math.min(220, Math.round(viewportH * 0.32)));
  const editorMinHeight = Math.max(38, Math.round(editorFontPx * 1.28 + 8));
  const usedEditorH = Math.max(
    editorMinHeight,
    Math.min(editorMaxHeight, editorActualH || editorMinHeight)
  );

  const boxBottom = boxRect.top + boxRect.minHeight;
  const boxCenterX = boxRect.left + boxRect.width / 2;

  // Prefer placing transparent editor immediately BELOW the live 3D text box; flip above if near bottom
  const belowBoxTop = boxBottom + 8;
  const aboveBoxTop = boxRect.top - usedEditorH - 8;
  const placeEditorBelow =
    belowBoxTop + usedEditorH <= viewportH - bottomReserved || aboveBoxTop < safeMargin;

  const editorTop = isEditing
    ? Math.max(
        safeMargin,
        Math.min(
          viewportH - usedEditorH - safeMargin,
          placeEditorBelow ? belowBoxTop : aboveBoxTop
        )
      )
    : boxBottom + 8;

  const editorLeft = Math.max(
    safeMargin,
    Math.min(viewportW - editorWidth - safeMargin, Math.round(boxCenterX - editorWidth / 2))
  );

  // Anchor toolbar closely above the stack (centered on box); flip below if insufficient space above
  const topObstacle = isEditing ? Math.min(boxRect.top, editorTop) : boxRect.top;
  const bottomObstacle = isEditing
    ? Math.max(boxBottom, editorTop + usedEditorH)
    : boxBottom;

  const preferAboveToolbarTop = topObstacle - toolbarH - 8;
  const fallbackBelowToolbarTop = bottomObstacle + 8;

  const toolbarTop =
    preferAboveToolbarTop >= safeMargin
      ? preferAboveToolbarTop
      : Math.max(
          safeMargin,
          Math.min(viewportH - toolbarH - safeMargin, fallbackBelowToolbarTop)
        );

  const toolbarLeft = Math.max(
    safeMargin,
    Math.min(viewportW - toolbarW - safeMargin, Math.round(boxCenterX - toolbarW / 2))
  );

  return {
    editorLeft,
    editorTop,
    editorWidth,
    editorMinHeight,
    editorMaxHeight,
    editorFontPx,
    toolbarLeft,
    toolbarTop,
  };
}

/**
 * Compact, grouped aged-manila-paper text formatting toolbar + transparent `contentEditable`
 * editor anchored to the active 3D text box across camera pan and zoom.
 */
export function BoardTextBoxEditorOverlay() {
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const selectedTextBoxId = useTextBoxesStore((s) => s.selectedTextBoxId);
  const editingTextBoxId = useTextBoxesStore((s) => s.editingTextBoxId);
  const textBoxes = useTextBoxesStore((s) => s.textBoxes);

  const activeBoxId = editingTextBoxId ?? selectedTextBoxId;
  const activeBox = useMemo(
    () => (activeBoxId ? textBoxes.find((b) => b.id === activeBoxId) ?? null : null),
    [activeBoxId, textBoxes]
  );
  const isEditing = Boolean(editingTextBoxId && activeBox?.id === editingTextBoxId);

  const canUndo = useTextBoxesStore((s) => s.past.length > 0);
  const canRedo = useTextBoxesStore((s) => s.future.length > 0);

  const startEditing = useTextBoxesStore((s) => s.startEditing);
  const updateDraftLive = useTextBoxesStore((s) => s.updateDraftLive);
  const finishEditing = useTextBoxesStore((s) => s.finishEditing);
  const cancelEditing = useTextBoxesStore((s) => s.cancelEditing);

  const setBoxTextStyle = useTextBoxesStore((s) => s.setBoxTextStyle);
  const applyTextStyleToRange = useTextBoxesStore((s) => s.applyTextStyleToRange);
  const setBoxFontFamily = useTextBoxesStore((s) => s.setBoxFontFamily);
  const applyFontToRange = useTextBoxesStore((s) => s.applyFontToRange);
  const setBoxFontSize = useTextBoxesStore((s) => s.setBoxFontSize);
  const applyFontSizeToRange = useTextBoxesStore((s) => s.applyFontSizeToRange);
  const setBoxBold = useTextBoxesStore((s) => s.setBoxBold);
  const applyBoldToRange = useTextBoxesStore((s) => s.applyBoldToRange);
  const setBoxItalic = useTextBoxesStore((s) => s.setBoxItalic);
  const applyItalicToRange = useTextBoxesStore((s) => s.applyItalicToRange);
  const setBoxUnderline = useTextBoxesStore((s) => s.setBoxUnderline);
  const applyUnderlineToRange = useTextBoxesStore((s) => s.applyUnderlineToRange);
  const setBoxStrike = useTextBoxesStore((s) => s.setBoxStrike);
  const applyStrikeToRange = useTextBoxesStore((s) => s.applyStrikeToRange);
  const toggleLineListType = useTextBoxesStore((s) => s.toggleLineListType);
  const toggleCheckbox = useTextBoxesStore((s) => s.toggleCheckbox);
  const uncheckAllCheckboxes = useTextBoxesStore((s) => s.uncheckAllCheckboxes);
  const clearCompletedCheckboxes = useTextBoxesStore((s) => s.clearCompletedCheckboxes);
  const applyBlockEdit = useTextBoxesStore((s) => s.applyBlockEdit);
  const setBoxColor = useTextBoxesStore((s) => s.setBoxColor);
  const applyColorToRange = useTextBoxesStore((s) => s.applyColorToRange);
  const setBoxAlign = useTextBoxesStore((s) => s.setBoxAlign);
  const setBoxBackgroundColor = useTextBoxesStore((s) => s.setBoxBackgroundColor);
  const setBoxBorderStyle = useTextBoxesStore((s) => s.setBoxBorderStyle);
  const setBoxBorderColor = useTextBoxesStore((s) => s.setBoxBorderColor);
  const setBoxTextStrokeColor = useTextBoxesStore((s) => s.setBoxTextStrokeColor);
  const clearFormatting = useTextBoxesStore((s) => s.clearFormatting);
  const undo = useTextBoxesStore((s) => s.undo);
  const redo = useTextBoxesStore((s) => s.redo);

  const editorRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const latestBoxRef = useRef(activeBox);
  latestBoxRef.current = activeBox;
  const isEditingRef = useRef(isEditing);
  isEditingRef.current = isEditing;

  const isComposingRef = useRef(false);
  const pickerOpenRef = useRef(false);
  const savedSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const skipNextDomSyncRef = useRef(false);
  const prevEditingIdRef = useRef<string | null>(null);
  const isEditingSizeInputRef = useRef(false);

  const [selectionState, setSelectionState] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const [boxStyleOpen, setBoxStyleOpen] = useState(false);
  const [customTarget, setCustomTarget] = useState<CustomColorTarget>(null);
  const [customDraft, setCustomDraft] = useState('#F2F0E6');
  const [customHexInput, setCustomHexInput] = useState('#F2F0E6');
  const [hexError, setHexError] = useState<string | null>(null);
  const [lineLimitNotice, setLineLimitNotice] = useState(false);
  const [sizeDraft, setSizeDraft] = useState('24');
  const [toolbarPos, setToolbarPos] = useState<{ left: number; top: number }>({
    left: 24,
    top: 84,
  });

  const lastToolbarKeyRef = useRef<string>('');
  const lastEditorGeomRef = useRef<string>('');

  const syncSavedSelection = useCallback(() => {
    const el = editorRef.current;
    if (!el || !isEditingRef.current) return;
    const offsets = getTextBoxSelectionOffsets(el);
    if (offsets) {
      savedSelectionRef.current = offsets;
      setSelectionState(offsets);
    }
  }, []);

  const applyProjectedGeometry = useCallback(() => {
    const box = latestBoxRef.current;
    if (!box) return;

    const project = useCameraStore.getState().projectWorldToScreen;
    const boxRect = computeEditorOverlayRect(
      box.x,
      box.y,
      box.width,
      box.height,
      box.fontSize,
      project,
      window.innerWidth,
      window.innerHeight
    );

    const ed = editorRef.current;
    const tb = toolbarRef.current;
    const tbW = tb?.offsetWidth || 420;
    const tbH = tb?.offsetHeight || 74;
    const edActualH = ed?.offsetHeight || 0;

    const placement = computeFloatingStackPlacement({
      boxRect,
      toolbarW: tbW,
      toolbarH: tbH,
      editorActualH: edActualH,
      isEditing: isEditingRef.current,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
    });

    if (ed && isEditingRef.current) {
      const edKey = `${placement.editorLeft}|${placement.editorTop}|${placement.editorWidth}|${placement.editorMinHeight}|${placement.editorMaxHeight}|${placement.editorFontPx}`;
      if (edKey !== lastEditorGeomRef.current) {
        lastEditorGeomRef.current = edKey;
        ed.style.left = `${placement.editorLeft}px`;
        ed.style.top = `${placement.editorTop}px`;
        ed.style.width = `${placement.editorWidth}px`;
        ed.style.minHeight = `${placement.editorMinHeight}px`;
        ed.style.maxHeight = `${placement.editorMaxHeight}px`;
        ed.style.fontSize = `${placement.editorFontPx}px`;
      }
    }

    const tbKey = `${placement.toolbarLeft}|${placement.toolbarTop}`;
    if (tbKey !== lastToolbarKeyRef.current) {
      lastToolbarKeyRef.current = tbKey;
      setToolbarPos({ left: placement.toolbarLeft, top: placement.toolbarTop });
    }
  }, []);

  useEffect(() => {
    if (!activeBox || isViewerOpen) {
      lastToolbarKeyRef.current = '';
      lastEditorGeomRef.current = '';
      setBoxStyleOpen(false);
      setCustomTarget(null);
      setHexError(null);
      pickerOpenRef.current = false;
      isEditingSizeInputRef.current = false;
      savedSelectionRef.current = { start: 0, end: 0 };
      setSelectionState({ start: 0, end: 0 });
      prevEditingIdRef.current = null;
      return;
    }

    if (!isEditing) {
      savedSelectionRef.current = { start: 0, end: 0 };
      setSelectionState({ start: 0, end: 0 });
      prevEditingIdRef.current = null;
    }
  }, [activeBox?.id, isEditing, isViewerOpen]);

  // Synchronize contentEditable DOM spans without resetting cursor during typing
  useLayoutEffect(() => {
    if (!activeBox || isViewerOpen) return;

    const el = editorRef.current;
    if (!isEditing || !el) {
      applyProjectedGeometry();
      return;
    }

    const justOpenedEditor = prevEditingIdRef.current !== activeBox.id;
    prevEditingIdRef.current = activeBox.id;

    if (skipNextDomSyncRef.current && !justOpenedEditor) {
      skipNextDomSyncRef.current = false;
      applyProjectedGeometry();
      return;
    }
    skipNextDomSyncRef.current = false;

    renderTextBoxStyledDom(
      el,
      activeBox.text,
      activeBox.runs,
      activeBox.color,
      activeBox.fontFamily,
      activeBox.bold,
      activeBox.italic,
      activeBox.underline,
      activeBox.fontSize,
      activeBox.textStyle,
      activeBox.strike,
      activeBox.blocks
    );
    applyProjectedGeometry();

    if (justOpenedEditor) {
      el.focus({ preventScroll: true });
      const endPos = activeBox.text.length;
      savedSelectionRef.current = { start: endPos, end: endPos };
      setSelectionState({ start: endPos, end: endPos });
      restoreTextBoxSelectionOffsets(el, endPos, endPos);
    } else if (!pickerOpenRef.current) {
      const len = activeBox.text.length;
      const s = Math.min(savedSelectionRef.current.start, len);
      const e = Math.min(savedSelectionRef.current.end, len);
      savedSelectionRef.current = { start: s, end: e };
      setSelectionState({ start: s, end: e });
      if (document.activeElement === el) {
        restoreTextBoxSelectionOffsets(el, s, e);
      }
    }
  }, [
    activeBox?.id,
    activeBox?.text,
    activeBox?.fontFamily,
    activeBox?.color,
    activeBox?.bold,
    activeBox?.italic,
    activeBox?.underline,
    activeBox?.strike,
    activeBox?.blocks,
    activeBox?.fontSize,
    activeBox?.textStyle,
    activeBox?.align,
    activeBox?.runs,
    isEditing,
    isViewerOpen,
    boxStyleOpen,
    customTarget,
    applyProjectedGeometry,
  ]);

  useLayoutEffect(() => {
    if (!activeBox || isViewerOpen) return;
    applyProjectedGeometry();
  }, [activeBox, isViewerOpen, boxStyleOpen, customTarget, applyProjectedGeometry]);

  useEffect(() => {
    if (!isEditing || isViewerOpen) return;
    const onSelectionChange = () => {
      if (isComposingRef.current || pickerOpenRef.current) return;
      syncSavedSelection();
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [isEditing, isViewerOpen, syncSavedSelection]);

  useEffect(() => {
    if (!activeBox || isViewerOpen) return;
    let rafId = 0;
    let active = true;

    const tick = () => {
      if (!active) return;
      applyProjectedGeometry();
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    const onResize = () => applyProjectedGeometry();
    window.addEventListener('resize', onResize);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [activeBox?.id, isEditing, isViewerOpen, applyProjectedGeometry]);

  useEffect(() => {
    if (!editingTextBoxId || isViewerOpen) return;

    const onPointerDown = (e: PointerEvent) => {
      if (pickerOpenRef.current) {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.('[data-textbox-popover="true"]')) return;
        pickerOpenRef.current = false;
      }
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (editorRef.current?.contains(target)) return;
      if (toolbarRef.current?.contains(target)) return;
      if (target.closest?.('[data-textbox-popover="true"]')) return;
      if (useBoardStore.getState().draggingHandle !== null) return;

      const textNow = editorRef.current
        ? serializeTextBoxEditorElement(editorRef.current)
        : latestBoxRef.current?.text ?? '';
      finishEditing(editingTextBoxId, textNow);
    };

    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown, true);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [editingTextBoxId, isViewerOpen, finishEditing]);

  const activeSelStyle = useMemo(() => {
    if (!activeBox) return null;
    const sStart = isEditing ? selectionState.start : 0;
    const sEnd = isEditing ? selectionState.end : 0;
    return getTextBoxSelectionStyleState(
      activeBox.runs,
      sStart,
      sEnd,
      activeBox.text.length,
      activeBox.color,
      activeBox.fontFamily,
      activeBox.bold,
      activeBox.italic,
      activeBox.underline,
      activeBox.fontSize,
      activeBox.textStyle,
      activeBox.strike
    );
  }, [activeBox, isEditing, selectionState]);

  const currentDisplaySize = activeSelStyle
    ? activeSelStyle.isFontSizeMixed || activeSelStyle.fontSize === null
      ? null
      : worldFontSizeToDisplaySize(activeSelStyle.fontSize)
    : 24;

  // Keep numeric font-size input synchronized with selection/box unless user is typing in it
  useEffect(() => {
    if (isEditingSizeInputRef.current) return;
    setSizeDraft(currentDisplaySize === null ? '' : String(currentDisplaySize));
  }, [currentDisplaySize, activeBox?.id]);

  if (!activeBox || isViewerOpen) return null;

  const hasRangeSelection = isEditing && selectionState.end > selectionState.start;
  const activeFontOpt = getTextBoxFontOption(
    activeSelStyle?.fontFamily ?? activeBox.fontFamily
  );
  const boldSupported = activeFontOpt.supportsBold;
  const italicSupported = activeFontOpt.supportsItalic;
  const isBoldActive = boldSupported && !activeSelStyle?.isBoldMixed && Boolean(activeSelStyle?.bold);
  const isItalicActive =
    italicSupported && !activeSelStyle?.isItalicMixed && Boolean(activeSelStyle?.italic);
  const isUnderlineActive =
    !activeSelStyle?.isUnderlineMixed && Boolean(activeSelStyle?.underline);
  const isStrikeActive =
    !activeSelStyle?.isStrikeMixed && Boolean(activeSelStyle?.strike);

  const normalizedBlocks = normalizeTextBoxBlocks(activeBox.blocks, activeBox.text);
  const touchedLines = isEditing
    ? getTextBoxTouchedLineIndices(activeBox.text, selectionState.start, selectionState.end)
    : normalizedBlocks.map((_, idx) => idx);
  const firstTouchedType = normalizedBlocks[touchedLines[0] ?? 0]?.type ?? 'text';
  const uniformTouchedType =
    touchedLines.length > 0 &&
    touchedLines.every((idx) => normalizedBlocks[idx]?.type === firstTouchedType)
      ? firstTouchedType
      : 'text';
  const checklistProgress = getTextBoxChecklistProgress(normalizedBlocks);

  const activeFace = resolveTextBoxFontFace(
    activeBox.fontFamily,
    activeBox.bold,
    activeBox.italic
  );
  const boxStyleOpt = getTextBoxStyleOption(activeBox.textStyle);

  const refocusAndRestore = (sel: { start: number; end: number }) => {
    if (!isEditingRef.current) return;
    const el = editorRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    restoreTextBoxSelectionOffsets(el, sel.start, sel.end);
    savedSelectionRef.current = sel;
    setSelectionState(sel);
  };

  const applyWithScope = (
    onSelection: (s: number, e: number) => void,
    onWholeBox: () => void,
    restoreFocus = true
  ) => {
    skipNextDomSyncRef.current = false;
    const sel = savedSelectionRef.current;
    if (isEditing && sel.end > sel.start) {
      onSelection(sel.start, sel.end);
    } else {
      onWholeBox();
    }
    if (isEditing && restoreFocus) {
      window.requestAnimationFrame(() => refocusAndRestore(sel));
    }
  };

  const handleApplyTextStyle = (styleId: TextBoxTextStyle) => {
    pickerOpenRef.current = false;
    applyWithScope(
      (s, e) => applyTextStyleToRange(activeBox.id, s, e, styleId),
      () => setBoxTextStyle(activeBox.id, styleId)
    );
  };

  const handleApplyFont = (fontFamily: TextBoxFontFamily) => {
    pickerOpenRef.current = false;
    applyWithScope(
      (s, e) => applyFontToRange(activeBox.id, s, e, fontFamily),
      () => setBoxFontFamily(activeBox.id, fontFamily)
    );
  };

  const handleApplyDisplayFontSize = (displayVal: number, restoreFocus: boolean) => {
    if (!Number.isFinite(displayVal)) return;
    const worldSize = displaySizeToWorldFontSize(displayVal);
    applyWithScope(
      (s, e) => applyFontSizeToRange(activeBox.id, s, e, worldSize),
      () => setBoxFontSize(activeBox.id, worldSize),
      restoreFocus
    );
  };

  const stepFontSize = (delta: number) => {
    const base = currentDisplaySize ?? worldFontSizeToDisplaySize(activeBox.fontSize);
    const next = Math.max(
      TEXTBOX_DISPLAY_SIZE_MIN,
      Math.min(TEXTBOX_DISPLAY_SIZE_MAX, base + delta)
    );
    setSizeDraft(String(next));
    handleApplyDisplayFontSize(next, true);
  };

  const handleToggleBold = () => {
    if (!boldSupported) return;
    const nextBold = !isBoldActive;
    applyWithScope(
      (s, e) => applyBoldToRange(activeBox.id, s, e, nextBold),
      () => setBoxBold(activeBox.id, nextBold)
    );
  };

  const handleToggleItalic = () => {
    if (!italicSupported) return;
    const nextItalic = !isItalicActive;
    applyWithScope(
      (s, e) => applyItalicToRange(activeBox.id, s, e, nextItalic),
      () => setBoxItalic(activeBox.id, nextItalic)
    );
  };

  const handleToggleUnderline = () => {
    const nextUnderline = !isUnderlineActive;
    applyWithScope(
      (s, e) => applyUnderlineToRange(activeBox.id, s, e, nextUnderline),
      () => setBoxUnderline(activeBox.id, nextUnderline)
    );
  };

  const handleToggleStrike = () => {
    const nextStrike = !isStrikeActive;
    applyWithScope(
      (s, e) => applyStrikeToRange(activeBox.id, s, e, nextStrike),
      () => setBoxStrike(activeBox.id, nextStrike)
    );
  };

  const handleToggleListType = (targetType: 'bullet' | 'number' | 'check') => {
    skipNextDomSyncRef.current = false;
    const sel = savedSelectionRef.current;
    const indices = isEditing
      ? getTextBoxTouchedLineIndices(activeBox.text, sel.start, sel.end)
      : normalizedBlocks.map((_, idx) => idx);
    toggleLineListType(activeBox.id, indices, targetType);
    if (isEditing) {
      window.requestAnimationFrame(() => refocusAndRestore(sel));
    }
  };

  const applyCustomColorForTarget = (
    target: Exclude<CustomColorTarget, null>,
    norm: string,
    restoreFocus: boolean
  ) => {
    setCustomDraft(norm);
    setCustomHexInput(norm);
    setHexError(null);
    if (target === 'text') {
      applyWithScope(
        (s, e) => applyColorToRange(activeBox.id, s, e, norm),
        () => setBoxColor(activeBox.id, norm),
        restoreFocus
      );
      return;
    }
    skipNextDomSyncRef.current = false;
    if (target === 'stroke') {
      setBoxTextStrokeColor(activeBox.id, norm);
    } else if (target === 'bg') {
      setBoxBackgroundColor(activeBox.id, norm);
    } else if (target === 'border') {
      setBoxBorderColor(activeBox.id, norm);
    }
    if (isEditing && restoreFocus) {
      const sel = savedSelectionRef.current;
      window.requestAnimationFrame(() => refocusAndRestore(sel));
    }
  };

  const handleApplyTextColor = (hex: string, restoreFocus = true) => {
    const norm = normalizeHexColor(hex);
    if (!norm) return;
    applyCustomColorForTarget('text', norm, restoreFocus);
  };

  const openCustomPickerFor = (target: Exclude<CustomColorTarget, null>) => {
    if (customTarget === target) {
      setCustomTarget(null);
      return;
    }
    const seed =
      target === 'text'
        ? activeSelStyle?.color ?? activeBox.color
        : target === 'stroke'
          ? activeBox.textStrokeColor ?? '#1B1612'
          : target === 'bg'
            ? activeBox.backgroundColor ?? '#1A241E'
            : activeBox.borderColor;
    setCustomDraft(seed);
    setCustomHexInput(seed);
    setHexError(null);
    setCustomTarget(target);
  };

  const handleClearFormatting = () => {
    applyWithScope(
      (s, e) => clearFormatting(activeBox.id, { start: s, end: e }),
      () => clearFormatting(activeBox.id)
    );
  };

  const commitCustomHex = () => {
    if (!customTarget) return;
    const norm = normalizeHexColor(customHexInput);
    if (!norm) {
      setHexError('Enter #RGB or #RRGGBB');
      return;
    }
    pickerOpenRef.current = false;
    applyCustomColorForTarget(customTarget, norm, true);
  };

  const syncFromDom = () => {
    const el = editorRef.current;
    if (!el || isComposingRef.current) return;
    const rawSerialized = serializeTextBoxEditorElement(el);
    const serialized = clampTextBoxText(rawSerialized);
    const wasClamped = serialized !== rawSerialized;
    const currentText = latestBoxRef.current?.text ?? '';
    if (serialized === currentText && !wasClamped) {
      syncSavedSelection();
      applyProjectedGeometry();
      return;
    }
    setLineLimitNotice(false);
    skipNextDomSyncRef.current = !wasClamped;
    updateDraftLive(activeBox.id, serialized, 'edit');
    syncSavedSelection();
  };

  const insertPlainTextAtSelection = (inserted: string) => {
    const el = editorRef.current;
    if (!el) return;
    const sel = getTextBoxSelectionOffsets(el) ?? {
      start: activeBox.text.length,
      end: activeBox.text.length,
    };
    const current = serializeTextBoxEditorElement(el);
    const remaining = Math.max(0, MAX_TEXTBOX_CHARS - (current.length - (sel.end - sel.start)));
    const slice = inserted.slice(0, remaining);
    const nextText = clampTextBoxText(
      current.slice(0, sel.start) + slice + current.slice(sel.end)
    );
    skipNextDomSyncRef.current = true;
    updateDraftLive(activeBox.id, nextText, 'paste');
    const latest = useTextBoxesStore.getState().textBoxes.find((b) => b.id === activeBox.id);
    renderTextBoxStyledDom(
      el,
      nextText,
      latest?.runs ?? [],
      activeBox.color,
      activeBox.fontFamily,
      activeBox.bold,
      activeBox.italic,
      activeBox.underline,
      activeBox.fontSize,
      activeBox.textStyle,
      activeBox.strike,
      latest?.blocks
    );
    const nextCaret = Math.min(nextText.length, sel.start + slice.length);
    savedSelectionRef.current = { start: nextCaret, end: nextCaret };
    setSelectionState({ start: nextCaret, end: nextCaret });
    restoreTextBoxSelectionOffsets(el, nextCaret, nextCaret);
    applyProjectedGeometry();
  };

  const selectedStyleValue =
    activeSelStyle?.isTextStyleMixed || !activeSelStyle?.textStyle
      ? 'mixed'
      : activeSelStyle.textStyle;
  const selectedFontValue =
    activeSelStyle?.isFontMixed || !activeSelStyle?.fontFamily
      ? 'mixed'
      : activeSelStyle.fontFamily;
  const hasBoxOptionsActive =
    activeBox.backgroundColor !== null ||
    activeBox.borderStyle !== 'none' ||
    activeBox.textStrokeColor !== null ||
    activeBox.align !== 'left';
  const alignButtons: Array<{ id: TextBoxAlign; label: string; Icon: typeof AlignLeft }> = [
    { id: 'left', label: 'Align left', Icon: AlignLeft },
    { id: 'center', label: 'Align center', Icon: AlignCenter },
    { id: 'right', label: 'Align right', Icon: AlignRight },
  ];
  const borderStyleButtons: Array<{ id: TextBoxBorderStyle; label: string }> = [
    { id: 'none', label: 'None' },
    { id: 'solid', label: 'Solid' },
    { id: 'dashed', label: 'Dashed' },
  ];

  return (
    <>
      {/* Fixed outer wrapper isolates positioning from .hud-paper-sheet { position: relative } */}
      <div
        ref={toolbarRef}
        data-textbox-popover="true"
        role="toolbar"
        aria-label="Text box formatting"
        style={{
          position: 'fixed',
          left: `${toolbarPos.left}px`,
          top: `${toolbarPos.top}px`,
          zIndex: 50,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.tagName === 'INPUT' || target?.tagName === 'SELECT') return;
          e.preventDefault();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (customTarget !== null) {
              pickerOpenRef.current = false;
              setCustomTarget(null);
              if (isEditing) refocusAndRestore(savedSelectionRef.current);
            } else if (boxStyleOpen) {
              setBoxStyleOpen(false);
              if (isEditing) refocusAndRestore(savedSelectionRef.current);
            } else if (isEditing) {
              cancelEditing(activeBox.id);
            } else {
              useTextBoxesStore.getState().selectTextBox(null);
            }
            return;
          }
          if (e.altKey && !e.ctrlKey && !e.metaKey) {
            const k = e.key.toLowerCase();
            if (k === 'z' && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              skipNextDomSyncRef.current = false;
              undo();
            } else if ((k === 'z' && e.shiftKey) || k === 'y') {
              e.preventDefault();
              e.stopPropagation();
              skipNextDomSyncRef.current = false;
              redo();
            }
          }
        }}
      >
        <div className="hud-paper-sheet hud-paper-curl flex max-w-[min(36rem,calc(100vw-24px))] flex-col gap-1.5 rounded-[4px] px-2.5 py-1.5">
          {/* Row 1: Text Style + Font + Numeric Size + B/I/U/S */}
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Text Style and Typography">
            {/* Text Style dropdown (Normal / H1..H6 / Subtitle / Paragraph / Small / Caption) */}
            <select
              aria-label="Text Style"
              title={`Text Style${hasRangeSelection ? ' (selection)' : ' (whole box)'}`}
              value={selectedStyleValue}
              onPointerDown={() => {
                pickerOpenRef.current = true;
              }}
              onFocus={() => {
                pickerOpenRef.current = true;
              }}
              onBlur={() => {
                pickerOpenRef.current = false;
              }}
              onChange={(e) => {
                const val = e.target.value;
                if (isValidTextBoxTextStyle(val)) {
                  handleApplyTextStyle(val);
                }
              }}
              className="h-[26px] max-w-[116px] cursor-pointer rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 font-hud-data text-xs font-bold text-[var(--hud-ink)]"
            >
              {selectedStyleValue === 'mixed' && (
                <option value="mixed" disabled>
                  Style (Mixed)
                </option>
              )}
              {TEXTBOX_TEXT_STYLES.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>

            {/* Font family dropdown */}
            <select
              aria-label="Font family"
              title={`Font family${hasRangeSelection ? ' (selection)' : ' (whole box)'}`}
              value={selectedFontValue}
              onPointerDown={() => {
                pickerOpenRef.current = true;
              }}
              onFocus={() => {
                pickerOpenRef.current = true;
              }}
              onBlur={() => {
                pickerOpenRef.current = false;
              }}
              onChange={(e) => {
                const val = e.target.value;
                if (isValidTextBoxFontFamily(val)) {
                  handleApplyFont(val);
                }
              }}
              className="h-[26px] max-w-[104px] cursor-pointer rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 font-hud-data text-xs font-bold text-[var(--hud-ink)]"
            >
              {selectedFontValue === 'mixed' && (
                <option value="mixed" disabled>
                  Font (Mixed)
                </option>
              )}
              {TEXTBOX_FONT_OPTIONS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>

            {/* Numeric font size stepper & manual input (8..96) */}
            <div className="flex items-center" role="group" aria-label="Font size">
              <button
                type="button"
                aria-label="Decrease font size"
                title="Decrease font size"
                onClick={(e) => stepFontSize(e.shiftKey ? -1 : -2)}
                className="hud-key flex h-[26px] w-[22px] items-center justify-center rounded-l-[2px]"
              >
                <Minus className="h-3 w-3" />
              </button>
              <input
                type="text"
                inputMode="numeric"
                aria-label="Numeric font size"
                title={`Font size (${TEXTBOX_DISPLAY_SIZE_MIN}-${TEXTBOX_DISPLAY_SIZE_MAX})${hasRangeSelection ? ' for selection' : ''}`}
                placeholder="—"
                value={sizeDraft}
                maxLength={3}
                onPointerDown={() => {
                  pickerOpenRef.current = true;
                  isEditingSizeInputRef.current = true;
                }}
                onFocus={(e) => {
                  pickerOpenRef.current = true;
                  isEditingSizeInputRef.current = true;
                  e.target.select();
                }}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^\d]/g, '');
                  setSizeDraft(cleaned);
                  const parsed = Number(cleaned);
                  if (
                    cleaned.length > 0 &&
                    Number.isFinite(parsed) &&
                    parsed >= TEXTBOX_DISPLAY_SIZE_MIN &&
                    parsed <= TEXTBOX_DISPLAY_SIZE_MAX
                  ) {
                    handleApplyDisplayFontSize(parsed, false);
                  }
                }}
                onBlur={() => {
                  pickerOpenRef.current = false;
                  isEditingSizeInputRef.current = false;
                  const parsed = Number(sizeDraft);
                  if (sizeDraft.length > 0 && Number.isFinite(parsed)) {
                    const clamped = Math.max(
                      TEXTBOX_DISPLAY_SIZE_MIN,
                      Math.min(TEXTBOX_DISPLAY_SIZE_MAX, Math.round(parsed))
                    );
                    setSizeDraft(String(clamped));
                    handleApplyDisplayFontSize(clamped, false);
                  } else {
                    setSizeDraft(currentDisplaySize === null ? '' : String(currentDisplaySize));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    pickerOpenRef.current = false;
                    isEditingSizeInputRef.current = false;
                    const parsed = Number(sizeDraft);
                    if (sizeDraft.length > 0 && Number.isFinite(parsed)) {
                      const clamped = Math.max(
                        TEXTBOX_DISPLAY_SIZE_MIN,
                        Math.min(TEXTBOX_DISPLAY_SIZE_MAX, Math.round(parsed))
                      );
                      setSizeDraft(String(clamped));
                      handleApplyDisplayFontSize(clamped, true);
                    } else if (isEditing) {
                      refocusAndRestore(savedSelectionRef.current);
                    }
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    stepFontSize(1);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    stepFontSize(-1);
                  }
                }}
                className="h-[26px] w-9 border-y border-[var(--hud-ink)] bg-[var(--hud-input-bg)] text-center font-hud-data text-xs font-bold text-[var(--hud-ink)] focus:outline-none"
              />
              <button
                type="button"
                aria-label="Increase font size"
                title="Increase font size"
                onClick={(e) => stepFontSize(e.shiftKey ? 1 : 2)}
                className="hud-key flex h-[26px] w-[22px] items-center justify-center rounded-r-[2px]"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            {/* Bold / Italic / Underline */}
            <div className="flex items-center gap-0.5" role="group" aria-label="Text decoration">
              <button
                type="button"
                disabled={!boldSupported}
                aria-pressed={isBoldActive}
                aria-label="Bold"
                title={
                  boldSupported
                    ? `Bold (Ctrl+B)${hasRangeSelection ? ' (selection)' : ''}`
                    : `${activeFontOpt.label} has no bold font`
                }
                onClick={handleToggleBold}
                className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!italicSupported}
                aria-pressed={isItalicActive}
                aria-label="Italic"
                title={
                  italicSupported
                    ? `Italic (Ctrl+I)${hasRangeSelection ? ' (selection)' : ''}`
                    : `${activeFontOpt.label} has no italic font`
                }
                onClick={handleToggleItalic}
                className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-pressed={isUnderlineActive}
                aria-label="Underline"
                title={`Underline (Ctrl+U)${hasRangeSelection ? ' (selection)' : ''}`}
                onClick={handleToggleUnderline}
                className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
              >
                <Underline className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-pressed={isStrikeActive}
                aria-label="Strikethrough"
                title={`Strikethrough (Ctrl+Shift+X)${hasRangeSelection ? ' (selection)' : ''}`}
                onClick={handleToggleStrike}
                className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Row 2: Color group + Lists/Checklist + Box + Editing actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--hud-paper-stitch)]/55 pt-1.5">
            {/* Color swatches + Custom */}
            <div className="flex items-center gap-1" role="group" aria-label="Color">
              {TEXTBOX_COLOR_PRESETS.map((sw) => {
                const active =
                  !activeSelStyle?.isColorMixed &&
                  activeSelStyle?.color?.toUpperCase() === sw.hex.toUpperCase();
                return (
                  <button
                    key={sw.id}
                    type="button"
                    aria-pressed={active}
                    aria-label={`Text color ${sw.label}`}
                    title={`${sw.label}${hasRangeSelection ? ' (selection)' : ' (whole box)'}`}
                    onClick={() => handleApplyTextColor(sw.hex)}
                    style={{ backgroundColor: sw.hex }}
                    className={[
                      'h-5 w-5 rounded-full border-2 transition-transform hover:scale-105',
                      active
                        ? 'scale-105 border-[var(--hud-ink)] ring-2 ring-[var(--hud-red)] ring-offset-1 ring-offset-[var(--hud-paper)]'
                        : 'border-[var(--hud-paper-border)]/80',
                    ].join(' ')}
                  />
                );
              })}

              <button
                type="button"
                aria-pressed={customTarget === 'text'}
                aria-label="Custom text color"
                title="Custom text color"
                onClick={() => openCustomPickerFor('text')}
                className="hud-key flex h-5 w-5 items-center justify-center rounded-full"
              >
                <Palette className="h-3 w-3" />
              </button>

              <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--hud-paper-stitch)]/60" />

              {/* Lists & Checklist */}
              <div className="flex items-center gap-0.5" role="group" aria-label="Lists and checklist">
                <button
                  type="button"
                  aria-pressed={uniformTouchedType === 'bullet'}
                  aria-label="Bullet list"
                  title="Bullet list (Shift+Enter continues, Shift+Enter on blank line exits)"
                  onClick={() => handleToggleListType('bullet')}
                  className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
                >
                  <List className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-pressed={uniformTouchedType === 'number'}
                  aria-label="Numbered list"
                  title="Numbered list"
                  onClick={() => handleToggleListType('number')}
                  className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
                >
                  <ListOrdered className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-pressed={uniformTouchedType === 'check'}
                  aria-label="Checklist"
                  title="Checklist (click checkbox on board or in editor to toggle)"
                  onClick={() => handleToggleListType('check')}
                  className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
                >
                  <ListChecks className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                aria-pressed={boxStyleOpen || hasBoxOptionsActive}
                aria-label="Box background, border, outline and alignment"
                title="Background, Border, Text Outline & Alignment"
                onClick={() => setBoxStyleOpen((v) => !v)}
                className="hud-key ml-0.5 flex h-[26px] items-center gap-1 rounded-[2px] px-1.5 font-hud-data text-xs font-bold"
              >
                <Square className="h-3 w-3" />
                <span>Box</span>
              </button>
            </div>

            {/* Editing actions: Clear, Undo, Redo, Done / Edit + Delete */}
            <div className="flex items-center gap-1" role="group" aria-label="Editing">
              <button
                type="button"
                onClick={handleClearFormatting}
                title={hasRangeSelection ? 'Clear selection formatting' : 'Clear formatting'}
                aria-label="Clear formatting"
                className="hud-key flex h-[26px] items-center gap-1 rounded-[2px] px-1.5 font-hud-data text-xs font-bold"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Clear</span>
              </button>

              <button
                type="button"
                disabled={!canUndo}
                onClick={() => {
                  skipNextDomSyncRef.current = false;
                  undo();
                }}
                title="Undo formatting (Alt+Z)"
                aria-label="Undo text formatting"
                className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                disabled={!canRedo}
                onClick={() => {
                  skipNextDomSyncRef.current = false;
                  redo();
                }}
                title="Redo formatting (Alt+Shift+Z)"
                aria-label="Redo text formatting"
                className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px]"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>

              {isEditing ? (
                <button
                  type="button"
                  onClick={() => {
                    const textNow = editorRef.current
                      ? serializeTextBoxEditorElement(editorRef.current)
                      : activeBox.text;
                    finishEditing(activeBox.id, textNow);
                  }}
                  className="hud-key h-[26px] rounded-[2px] px-2 font-hud-data text-xs font-bold"
                >
                  Done
                </button>
              ) : (
                <>
                  <LayerOrderButtons kind="textbox" id={activeBox.id} compact />
                  <button
                    type="button"
                    onClick={() => startEditing(activeBox.id)}
                    title="Edit text content"
                    aria-label="Edit text box"
                    className="hud-key flex h-[26px] items-center gap-1 rounded-[2px] px-2 font-hud-data text-xs font-bold"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteBoardSelection([{ kind: 'textbox', id: activeBox.id }])}
                    title="Delete text box (Delete)"
                    aria-label="Delete text box"
                    className="hud-key flex h-[26px] w-[26px] items-center justify-center rounded-[2px] text-[var(--hud-red)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Checklist progress & quick cleanup strip (shown when checklist lines exist or max-line limit hit) */}
          {(checklistProgress.total > 0 || lineLimitNotice) && (
            <div
              role="group"
              aria-label="Checklist controls"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--hud-paper-stitch)]/50 pt-1 font-hud-data text-[11px]"
            >
              {checklistProgress.total > 0 ? (
                <div className="flex items-center gap-1.5">
                  <span
                    aria-label="Checklist progress"
                    className="rounded-[2px] border border-[var(--hud-paper-stitch)]/70 bg-[var(--hud-surface-recessed)] px-1.5 py-0.5 font-bold text-[var(--hud-ink)]"
                  >
                    Done {checklistProgress.done}/{checklistProgress.total}
                  </span>
                  {checklistProgress.done > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          skipNextDomSyncRef.current = false;
                          uncheckAllCheckboxes(activeBox.id);
                        }}
                        className="hud-key h-5 rounded-[2px] px-1.5 text-[11px] font-bold"
                      >
                        Uncheck all
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          skipNextDomSyncRef.current = false;
                          clearCompletedCheckboxes(activeBox.id);
                        }}
                        className="hud-key h-5 rounded-[2px] px-1.5 text-[11px] font-bold text-[var(--hud-red)]"
                      >
                        Clear done
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <span />
              )}
              {lineLimitNotice && (
                <span role="status" className="font-bold text-[var(--hud-red)]">
                  Max {MAX_TEXTBOX_LINES} lines
                </span>
              )}
            </div>
          )}

          {/* Expandable Box & Outline Panel (Align, Text Outline, Background Color, Border Style & Color) */}
          {boxStyleOpen && (
            <div
              data-textbox-popover="true"
              role="group"
              aria-label="Box style, outline and alignment"
              className="flex flex-col gap-1.5 border-t border-dashed border-[var(--hud-paper-stitch)] pt-1.5"
            >
              {/* Align + Text Outline */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <span className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
                    Align
                  </span>
                  {alignButtons.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={activeBox.align === id}
                      aria-label={label}
                      title={label}
                      onClick={() => setBoxAlign(activeBox.id, id)}
                      className="hud-key flex h-6 w-6 items-center justify-center rounded-[2px]"
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>

                <span aria-hidden="true" className="h-4 w-px bg-[var(--hud-paper-stitch)]/60" />

                <div className="flex items-center gap-1">
                  <span className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
                    Outline
                  </span>
                  {TEXTBOX_STROKE_PRESETS.map((st) => {
                    const active =
                      st.hex === null
                        ? activeBox.textStrokeColor === null
                        : activeBox.textStrokeColor?.toUpperCase() === st.hex.toUpperCase();
                    return st.hex === null ? (
                      <button
                        key={st.id}
                        type="button"
                        aria-pressed={active}
                        aria-label="No text outline"
                        title="No text outline"
                        onClick={() => setBoxTextStrokeColor(activeBox.id, null)}
                        className="hud-key h-5 rounded-[2px] px-1.5 font-hud-data text-[11px] font-bold"
                      >
                        Off
                      </button>
                    ) : (
                      <button
                        key={st.id}
                        type="button"
                        aria-pressed={active}
                        aria-label={st.label}
                        title={st.label}
                        onClick={() => setBoxTextStrokeColor(activeBox.id, st.hex)}
                        style={{ backgroundColor: st.hex }}
                        className={[
                          'h-5 w-5 rounded-full border-2 transition-transform hover:scale-105',
                          active
                            ? 'scale-105 border-[var(--hud-ink)] ring-2 ring-[var(--hud-red)] ring-offset-1 ring-offset-[var(--hud-paper)]'
                            : 'border-[var(--hud-paper-border)]/80',
                        ].join(' ')}
                      />
                    );
                  })}
                  <button
                    type="button"
                    aria-pressed={customTarget === 'stroke'}
                    aria-label="Custom text outline color"
                    title="Custom text outline color"
                    onClick={() => openCustomPickerFor('stroke')}
                    className="hud-key flex h-5 w-5 items-center justify-center rounded-full"
                  >
                    <Palette className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Background Color */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
                  Bg
                </span>
                {TEXTBOX_BG_PRESETS.map((bg) => {
                  const active =
                    bg.hex === null
                      ? activeBox.backgroundColor === null
                      : activeBox.backgroundColor?.toUpperCase() === bg.hex.toUpperCase();
                  return bg.hex === null ? (
                    <button
                      key={bg.id}
                      type="button"
                      aria-pressed={active}
                      aria-label="Transparent box background"
                      title="Transparent background"
                      onClick={() => setBoxBackgroundColor(activeBox.id, null)}
                      className="hud-key h-5 rounded-[2px] px-1.5 font-hud-data text-[11px] font-bold"
                    >
                      None
                    </button>
                  ) : (
                    <button
                      key={bg.id}
                      type="button"
                      aria-pressed={active}
                      aria-label={`Background ${bg.label}`}
                      title={`Background: ${bg.label}`}
                      onClick={() => setBoxBackgroundColor(activeBox.id, bg.hex)}
                      style={{ backgroundColor: bg.hex }}
                      className={[
                        'h-5 w-5 rounded-[3px] border-2 transition-transform hover:scale-105',
                        active
                          ? 'scale-105 border-[var(--hud-ink)] ring-2 ring-[var(--hud-red)] ring-offset-1 ring-offset-[var(--hud-paper)]'
                          : 'border-[var(--hud-paper-border)]/80',
                      ].join(' ')}
                    />
                  );
                })}
                <button
                  type="button"
                  aria-pressed={customTarget === 'bg'}
                  aria-label="Custom background color"
                  title="Custom background color"
                  onClick={() => openCustomPickerFor('bg')}
                  className="hud-key flex h-5 w-5 items-center justify-center rounded-full"
                >
                  <Palette className="h-3 w-3" />
                </button>
              </div>

              {/* Border Style & Border Color */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
                  Border
                </span>
                {borderStyleButtons.map((bs) => (
                  <button
                    key={bs.id}
                    type="button"
                    aria-pressed={activeBox.borderStyle === bs.id}
                    aria-label={`Border ${bs.label}`}
                    title={`Border: ${bs.label}`}
                    onClick={() => setBoxBorderStyle(activeBox.id, bs.id)}
                    className="hud-key h-5 rounded-[2px] px-1.5 font-hud-data text-[11px] font-bold"
                  >
                    {bs.label}
                  </button>
                ))}
                {TEXTBOX_BORDER_COLOR_PRESETS.map((bd) => {
                  const active =
                    activeBox.borderStyle !== 'none' &&
                    activeBox.borderColor.toUpperCase() === bd.hex.toUpperCase();
                  return (
                    <button
                      key={bd.id}
                      type="button"
                      aria-pressed={active}
                      aria-label={`Border color ${bd.label}`}
                      title={`Border color: ${bd.label}`}
                      onClick={() => setBoxBorderColor(activeBox.id, bd.hex)}
                      style={{ backgroundColor: bd.hex }}
                      className={[
                        'h-5 w-5 rounded-[3px] border-2 transition-transform hover:scale-105',
                        active
                          ? 'scale-105 border-[var(--hud-ink)] ring-2 ring-[var(--hud-red)] ring-offset-1 ring-offset-[var(--hud-paper)]'
                          : 'border-[var(--hud-paper-border)]/80',
                      ].join(' ')}
                    />
                  );
                })}
                <button
                  type="button"
                  aria-pressed={customTarget === 'border'}
                  aria-label="Custom border color"
                  title="Custom border color"
                  onClick={() => openCustomPickerFor('border')}
                  className="hud-key flex h-5 w-5 items-center justify-center rounded-full"
                >
                  <Palette className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          {/* Inline Custom HEX Color Picker Drawer (shared across Text / Outline / Bg / Border) */}
          {customTarget !== null && (
            <div
              data-textbox-popover="true"
              className="flex flex-wrap items-center gap-1.5 border-t border-dashed border-[var(--hud-paper-stitch)] pt-1.5"
            >
              <span className="font-hud-data text-xs font-bold text-[var(--hud-ink)]">
                {CUSTOM_TARGET_LABELS[customTarget]}:
              </span>
              <input
                type="color"
                aria-label={CUSTOM_TARGET_LABELS[customTarget]}
                value={customDraft}
                onPointerDown={() => {
                  pickerOpenRef.current = true;
                }}
                onFocus={() => {
                  pickerOpenRef.current = true;
                }}
                onBlur={() => {
                  pickerOpenRef.current = false;
                }}
                onChange={(e) => {
                  const norm = normalizeHexColor(e.target.value);
                  if (norm && customTarget) {
                    applyCustomColorForTarget(customTarget, norm, false);
                  }
                }}
                className="h-7 w-8 cursor-pointer rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] p-0.5"
              />
              <input
                type="text"
                value={customHexInput}
                maxLength={8}
                aria-label="Custom hex color code"
                onPointerDown={() => {
                  pickerOpenRef.current = true;
                }}
                onFocus={() => {
                  pickerOpenRef.current = true;
                }}
                onBlur={() => {
                  pickerOpenRef.current = false;
                }}
                onChange={(e) => {
                  setCustomHexInput(e.target.value);
                  if (hexError) setHexError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitCustomHex();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    pickerOpenRef.current = false;
                    setCustomTarget(null);
                    if (isEditing) {
                      refocusAndRestore(savedSelectionRef.current);
                    }
                  }
                }}
                className="w-24 rounded-[2px] border border-[var(--hud-ink)]/60 bg-[var(--hud-input-bg)] px-2 py-1 font-hud-data text-xs font-bold uppercase text-[var(--hud-ink)]"
              />
              <button
                type="button"
                onClick={commitCustomHex}
                className="hud-key h-7 rounded-[2px] px-2 font-hud-data text-xs font-bold"
              >
                Apply
              </button>
              <button
                type="button"
                onClick={() => {
                  pickerOpenRef.current = false;
                  setCustomTarget(null);
                }}
                className="hud-key h-7 rounded-[2px] px-2 font-hud-data text-xs font-bold"
              >
                Close
              </button>
              {hexError && (
                <span role="alert" className="font-hud-data text-xs font-bold text-[var(--hud-red)]">
                  {hexError}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Transparent plain-text contentEditable editor positioned adjacent to (never covering) live 3D text */}
      {isEditing && (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Board text editor"
          spellCheck={false}
          data-empty={activeBox.text.length === 0 ? 'true' : 'false'}
          data-placeholder="Type..."
          className="tb-editor-surface"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            const checkBtn = (e.target as HTMLElement | null)?.closest?.(
              '[data-tb-check-idx]'
            );
            if (checkBtn) {
              // Keep caret/selection intact inside contentEditable when toggling inline checkboxes
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onClick={(e) => {
            const checkBtn = (e.target as HTMLElement | null)?.closest?.(
              '[data-tb-check-idx]'
            ) as HTMLElement | null;
            if (!checkBtn) return;
            e.preventDefault();
            e.stopPropagation();
            const rawIdx = checkBtn.dataset.tbCheckIdx;
            const idx = rawIdx !== undefined ? Number(rawIdx) : Number.NaN;
            if (!Number.isInteger(idx) || idx < 0) return;
            skipNextDomSyncRef.current = false;
            const sel = savedSelectionRef.current;
            toggleCheckbox(activeBox.id, idx);
            window.requestAnimationFrame(() => refocusAndRestore(sel));
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onMouseUp={syncSavedSelection}
          onKeyUp={syncSavedSelection}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
            syncFromDom();
          }}
          onInput={syncFromDom}
          onPaste={(e) => {
            e.preventDefault();
            const plain = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r/g, '');
            if (!plain) return;
            insertPlainTextAtSelection(plain);
          }}
          onKeyDown={(e) => {
            if (isComposingRef.current) return;

            if ((e.ctrlKey || e.metaKey) && !e.altKey) {
              const lower = e.key.toLowerCase();
              if (lower === 'b') {
                e.preventDefault();
                e.stopPropagation();
                handleToggleBold();
                return;
              }
              if (lower === 'i') {
                e.preventDefault();
                e.stopPropagation();
                handleToggleItalic();
                return;
              }
              if (lower === 'u') {
                e.preventDefault();
                e.stopPropagation();
                handleToggleUnderline();
                return;
              }
              if (lower === 'x' && e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                handleToggleStrike();
                return;
              }
            }

            if (e.altKey && !e.ctrlKey && !e.metaKey) {
              const k = e.key.toLowerCase();
              if (k === 'z' && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                skipNextDomSyncRef.current = false;
                undo();
                return;
              }
              if ((k === 'z' && e.shiftKey) || k === 'y') {
                e.preventDefault();
                e.stopPropagation();
                skipNextDomSyncRef.current = false;
                redo();
                return;
              }
            }

            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              if (customTarget !== null) {
                pickerOpenRef.current = false;
                setCustomTarget(null);
                return;
              }
              if (boxStyleOpen) {
                setBoxStyleOpen(false);
                return;
              }
              cancelEditing(activeBox.id);
              return;
            }

            if (e.key === 'Backspace' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
              const el = editorRef.current;
              const sel = el ? getTextBoxSelectionOffsets(el) : null;
              if (el && sel && sel.start === sel.end) {
                const currentText = serializeTextBoxEditorElement(el);
                const ranges = getTextBoxLineRanges(currentText);
                const blocksNow = normalizeTextBoxBlocks(activeBox.blocks, currentText);
                const lineIdx = ranges.findIndex((r) => r.start === sel.start);
                if (lineIdx !== -1 && blocksNow[lineIdx]?.type !== 'text') {
                  e.preventDefault();
                  e.stopPropagation();
                  skipNextDomSyncRef.current = false;
                  const nextBlocks = blocksNow.map((blk, i) =>
                    i === lineIdx ? { type: 'text' as const, checked: false } : blk
                  );
                  applyBlockEdit(activeBox.id, currentText, nextBlocks, activeBox.runs);
                  window.requestAnimationFrame(() => refocusAndRestore(sel));
                  return;
                }
              }
            }

            if (e.key === 'Enter' && e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              const el = editorRef.current;
              const sel = (el ? getTextBoxSelectionOffsets(el) : null) ?? savedSelectionRef.current;
              const currentText = el ? serializeTextBoxEditorElement(el) : activeBox.text;
              const res = applyTextBoxNewlineWithBlocks(
                currentText,
                activeBox.blocks,
                activeBox.runs,
                sel.start,
                sel.end,
                {
                  color: activeBox.color,
                  fontFamily: activeBox.fontFamily,
                  bold: activeBox.bold,
                  italic: activeBox.italic,
                  underline: activeBox.underline,
                  strike: activeBox.strike,
                  fontSize: activeBox.fontSize,
                  textStyle: activeBox.textStyle,
                }
              );
              if (!res.handled) {
                setLineLimitNotice(true);
                return;
              }
              setLineLimitNotice(false);
              skipNextDomSyncRef.current = false;
              savedSelectionRef.current = { start: res.caret, end: res.caret };
              setSelectionState({ start: res.caret, end: res.caret });
              applyBlockEdit(activeBox.id, res.text, res.blocks, res.runs);
              window.requestAnimationFrame(() =>
                refocusAndRestore({ start: res.caret, end: res.caret })
              );
              return;
            }

            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              const textNow = editorRef.current
                ? serializeTextBoxEditorElement(editorRef.current)
                : activeBox.text;
              finishEditing(activeBox.id, textNow);
            }
          }}
          style={{
            position: 'fixed',
            left: '50%',
            top: '55%',
            zIndex: 45,
            background: activeBox.backgroundColor ?? 'transparent',
            backgroundColor: activeBox.backgroundColor ?? 'transparent',
            border:
              activeBox.borderStyle === 'none'
                ? '1px dashed rgba(242, 240, 230, 0.42)'
                : `1.5px ${activeBox.borderStyle} ${activeBox.borderColor}`,
            borderRadius: '3px',
            boxShadow: 'none',
            textShadow: activeBox.textStrokeColor
              ? `0 0 2px ${activeBox.textStrokeColor}`
              : '0 1px 2px rgba(0, 0, 0, 0.55)',
            outline: 'none',
            padding: '3px 6px',
            margin: 0,
            overflowY: 'auto',
            color: activeBox.color,
            fontFamily: activeFace.cssFamily,
            fontWeight: activeFace.weight,
            fontStyle: activeFace.style,
            textDecoration:
              [
                activeBox.underline ? 'underline' : '',
                activeBox.strike ? 'line-through' : '',
              ]
                .filter(Boolean)
                .join(' ') || 'none',
            textAlign: activeBox.align,
            lineHeight: boxStyleOpt.lineHeight,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'break-word',
            caretColor: activeBox.color,
          }}
        />
      )}
    </>
  );
}

function isTextBoxErrorStatus(message: string): boolean {
  return /could not|failed|limit|error|unable/i.test(message);
}

export function TextBoxStatusToastView({
  statusMessage,
  onDismiss,
}: {
  statusMessage: string | null;
  onDismiss: () => void;
}) {
  if (!statusMessage) return null;

  const isError = isTextBoxErrorStatus(statusMessage);

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className={`hud-paper-sheet hud-paper-curl fixed right-4 top-40 z-50 flex max-w-[min(22rem,calc(100vw-24px))] items-center gap-2 rounded-[4px] border px-3 py-2 shadow-[0_8px_18px_rgba(0,0,0,0.55)] ${
        isError ? 'border-[var(--hud-red)]' : 'border-[var(--hud-paper-stitch)]'
      }`}
    >
      <span
        className={`font-hud-data text-sm font-bold ${
          isError ? 'text-[var(--hud-red)]' : 'text-[var(--hud-ink)]'
        }`}
      >
        {statusMessage}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss text box message"
        className="hud-key flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/**
 * Displays TextBox limit, storage-error, and item-removal status notices using
 * the existing Detective HUD toast stack (never unmounted when selection clears).
 */
export function TextBoxStatusToast() {
  const statusMessage = useTextBoxesStore((s) => s.statusMessage);
  const clearStatusMessage = useTextBoxesStore((s) => s.clearStatusMessage);

  useEffect(() => {
    if (!statusMessage) return;
    const t = window.setTimeout(() => clearStatusMessage(), 5000);
    return () => window.clearTimeout(t);
  }, [statusMessage, clearStatusMessage]);

  return (
    <TextBoxStatusToastView
      statusMessage={statusMessage}
      onDismiss={clearStatusMessage}
    />
  );
}
