import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useCameraStore } from '../../store/useCameraStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import {
  MAX_TEXTBOX_CHARS,
  MAX_TEXTBOX_HEIGHT,
  MIN_TEXTBOX_HEIGHT,
  TEXTBOX_SIZE_WORLD_HEIGHT,
  type TextAnnotation,
  clampTextBoxText,
  getTextBoxFontCss,
} from '../../types/drawing';
import {
  type ProjectedTextBoxRect,
  subscribeTextBoxProjectedAnchor,
} from '../../utils/textBoxTextures';

/**
 * Excalidraw-style direct-on-board text editor.
 * Renders a bare, seamlessly aligned inline <textarea> directly over the annotation's
 * 3D world bounds (no separate card header, dialog, or modal) while contextual styling
 * controls remain available inside `DrawingToolbarPopover`.
 */
export function TextBoxEditorOverlay() {
  const editingTextBoxId = useDrawingsStore((s) => s.editingTextBoxId);
  const annotations = useDrawingsStore((s) => s.annotations);
  const updateTextBoxDraftLive = useDrawingsStore((s) => s.updateTextBoxDraftLive);
  const finishEditingTextBox = useDrawingsStore((s) => s.finishEditingTextBox);
  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const textbox = editingTextBoxId
    ? (annotations.find(
        (a): a is TextAnnotation => a.id === editingTextBoxId && a.kind === 'textbox'
      ) ?? null)
    : null;

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pxPerUnitRef = useRef<number>(96);

  const applyProjectedRect = useCallback((rect: ProjectedTextBoxRect) => {
    const el = textareaRef.current;
    if (!el) return;

    const wPx = Math.max(84, Math.min(window.innerWidth - 24, rect.widthPx));
    const hPx = Math.max(36, Math.min(window.innerHeight - 24, rect.heightPx));
    const pad = 12;
    const clampedCx = Math.max(
      wPx / 2 + pad,
      Math.min(window.innerWidth - wPx / 2 - pad, rect.centerX)
    );
    const clampedCy = Math.max(
      hPx / 2 + pad,
      Math.min(window.innerHeight - hPx / 2 - pad, rect.centerY)
    );

    pxPerUnitRef.current = Math.max(16, rect.heightPx / Math.max(0.2, rect.heightPx / (rect.fontPx / Math.max(0.12, TEXTBOX_SIZE_WORLD_HEIGHT.m))));
    if (rect.fontPx > 0 && textbox) {
      pxPerUnitRef.current =
        rect.fontPx / TEXTBOX_SIZE_WORLD_HEIGHT[textbox.fontSize];
    }

    el.style.left = `${clampedCx}px`;
    el.style.top = `${clampedCy}px`;
    el.style.width = `${Math.round(wPx)}px`;
    el.style.minHeight = `${Math.round(hPx)}px`;
    el.style.fontSize = `${Math.max(13, Math.round(rect.fontPx))}px`;
    el.style.transform = `translate(-50%, -50%) rotate(${rect.rotationRad}rad)`;
    el.style.visibility = 'visible';
  }, [textbox]);

  useEffect(() => {
    if (!textbox) return;
    const el = textareaRef.current;
    if (el && el.value !== textbox.text) {
      el.value = textbox.text;
    }
    const rafId = window.requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        const len = ta.value.length;
        ta.setSelectionRange(len, len);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [textbox?.id]);

  // Initial placement + real-time 60fps camera tracking via TextBoxAnchorTracker
  useLayoutEffect(() => {
    if (!textbox) return;

    const placeFallback = () => {
      if (!projectWorldToScreen) return;
      const c = projectWorldToScreen(textbox.x, textbox.y);
      const rEdge = projectWorldToScreen(textbox.x + textbox.width / 2, textbox.y);
      const tEdge = projectWorldToScreen(textbox.x, textbox.y + textbox.height / 2);
      if (!c) return;
      const wPx = rEdge ? Math.max(100, Math.abs(rEdge.x - c.x) * 2) : 240;
      const hPx = tEdge ? Math.max(44, Math.abs(tEdge.y - c.y) * 2) : 96;
      const ppu = hPx / Math.max(0.2, textbox.height);
      applyProjectedRect({
        id: textbox.id,
        centerX: c.x,
        centerY: c.y,
        widthPx: wPx,
        heightPx: hPx,
        fontPx: TEXTBOX_SIZE_WORLD_HEIGHT[textbox.fontSize] * ppu,
        rotationRad: -(textbox.rotation ?? 0),
      });
    };

    placeFallback();

    const unsub = subscribeTextBoxProjectedAnchor((rect) => {
      if (rect.id === textbox.id) {
        applyProjectedRect(rect);
      }
    });
    window.addEventListener('resize', placeFallback);
    return () => {
      unsub();
      window.removeEventListener('resize', placeFallback);
    };
  }, [
    textbox?.id,
    textbox?.x,
    textbox?.y,
    textbox?.width,
    textbox?.height,
    textbox?.fontSize,
    textbox?.rotation,
    projectWorldToScreen,
    applyProjectedRect,
  ]);

  // Escape or outside click commits cleanly (clicking DrawingToolbarPopover stays INSIDE so formatting never blurs)
  useEffect(() => {
    if (!textbox) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        finishEditingTextBox(textbox.id, textareaRef.current?.value);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (textareaRef.current?.contains(target)) return;
      if (target.closest?.('[data-drawing-popover="true"]')) return;
      finishEditingTextBox(textbox.id, textareaRef.current?.value);
    };

    window.addEventListener('keydown', onKeyDown, true);
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown, true);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [textbox, finishEditingTextBox]);

  if (!textbox) return null;

  const fontMeta = getTextBoxFontCss(textbox.fontFamily);
  const inkColor =
    textbox.bgStyle === 'paper' && textbox.color === '#F4F1EA'
      ? '#231C16'
      : textbox.color;

  const bgCss =
    textbox.bgStyle === 'paper'
      ? '#EADBB8'
      : textbox.bgStyle === 'highlight'
        ? 'rgba(230, 184, 76, 0.28)'
        : 'transparent';

  const borderCss =
    textbox.bgStyle === 'paper'
      ? '1.5px solid #7C6343'
      : textbox.bgStyle === 'highlight'
        ? '1.5px dashed rgba(230, 184, 76, 0.85)'
        : '1px dashed rgba(230, 184, 76, 0.72)';

  return (
    <textarea
      ref={textareaRef}
      value={textbox.text}
      maxLength={MAX_TEXTBOX_CHARS}
      aria-label="Direct board text annotation"
      placeholder="Type here..."
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        const clamped = clampTextBoxText(e.target.value);
        const ta = textareaRef.current;
        let nextWorldH = textbox.height;
        if (ta) {
          ta.style.height = 'auto';
          const neededPx = ta.scrollHeight;
          ta.style.height = `${neededPx}px`;
          const ppu = Math.max(24, pxPerUnitRef.current);
          nextWorldH = Math.max(
            MIN_TEXTBOX_HEIGHT,
            Math.min(MAX_TEXTBOX_HEIGHT, Math.max(textbox.height, neededPx / ppu))
          );
        }
        updateTextBoxDraftLive(textbox.id, clamped, nextWorldH);
      }}
      style={{
        position: 'fixed',
        left: '50%',
        top: '50%',
        visibility: 'hidden',
        zIndex: 45,
        fontFamily: fontMeta.cssFamily,
        fontWeight: textbox.bold ? 700 : 400,
        fontStyle: textbox.italic && fontMeta.supportsItalic ? 'italic' : 'normal',
        textAlign: textbox.align,
        color: inkColor,
        backgroundColor: bgCss,
        border: borderCss,
        lineHeight: 1.24,
        padding: '6px 8px',
        resize: 'none',
        overflow: 'hidden',
        borderRadius: '3px',
        outline: 'none',
        textShadow:
          textbox.bgStyle === 'transparent'
            ? '0 1px 3px rgba(0, 0, 0, 0.55)'
            : 'none',
      }}
    />
  );
}
