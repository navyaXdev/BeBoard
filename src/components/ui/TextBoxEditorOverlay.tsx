import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Italic,
  Trash2,
} from 'lucide-react';
import { useCameraStore } from '../../store/useCameraStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import {
  DRAWING_COLORS,
  MAX_TEXTBOX_CHARS,
  TEXTBOX_FONT_OPTIONS,
  type TextAnnotation,
  type TextBoxAlign,
  type TextBoxBgStyle,
  type TextBoxSizePreset,
  clampTextBoxText,
} from '../../types/drawing';
import { subscribeTextBoxProjectedAnchor } from '../../utils/textBoxTextures';

const SIZE_LABELS: ReadonlyArray<{ id: TextBoxSizePreset; label: string }> = [
  { id: 's', label: 'S' },
  { id: 'm', label: 'M' },
  { id: 'l', label: 'L' },
  { id: 'xl', label: 'XL' },
];

const BG_LABELS: ReadonlyArray<{ id: TextBoxBgStyle; label: string }> = [
  { id: 'transparent', label: 'None' },
  { id: 'paper', label: 'Paper' },
  { id: 'highlight', label: 'Mark' },
];

/**
 * Compact inline editor anchored near a TextBox annotation's projected 3D position.
 * Tracks camera pan/orbit/zoom in real time via `subscribeTextBoxProjectedAnchor`,
 * never renders as a full-screen modal, and keeps clicks/keyboard isolated from board controls.
 */
export function TextBoxEditorOverlay() {
  const editingTextBoxId = useDrawingsStore((s) => s.editingTextBoxId);
  const annotations = useDrawingsStore((s) => s.annotations);
  const startEditingTextBox = useDrawingsStore((s) => s.startEditingTextBox);
  const updateAnnotation = useDrawingsStore((s) => s.updateAnnotation);
  const deleteAnnotation = useDrawingsStore((s) => s.deleteAnnotation);
  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const textbox = editingTextBoxId
    ? (annotations.find(
        (a): a is TextAnnotation => a.id === editingTextBoxId && a.kind === 'textbox'
      ) ?? null)
    : null;

  const [draftText, setDraftText] = useState('');
  const draftRef = useRef('');
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const applyClampedScreenPos = useCallback((sx: number, sy: number) => {
    const el = containerRef.current;
    if (!el) return;
    const margin = 12;
    const w = el.offsetWidth || 320;
    const h = el.offsetHeight || 240;
    const clampedLeft = Math.round(
      Math.max(margin, Math.min(window.innerWidth - w - margin, sx - w / 2))
    );
    // Prefer slightly above top edge of annotation box, flipping cleanly if close to top edge
    const preferAbove = sy - h - 14 >= margin;
    const idealTop = preferAbove ? sy - h - 14 : sy + 18;
    const clampedTop = Math.round(
      Math.max(margin, Math.min(window.innerHeight - h - margin, idealTop))
    );
    el.style.left = `${clampedLeft}px`;
    el.style.top = `${clampedTop}px`;
  }, []);

  useEffect(() => {
    if (!textbox) return;
    setDraftText(textbox.text);
    draftRef.current = textbox.text;
    const id = window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const len = textareaRef.current.value.length;
        textareaRef.current.setSelectionRange(len, len);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [textbox?.id]);

  // Initial placement & real-time camera tracking across pan/orbit/zoom/resize
  useLayoutEffect(() => {
    if (!textbox) return;

    const placeFromStore = () => {
      const proj = projectWorldToScreen
        ? projectWorldToScreen(textbox.x, textbox.y + textbox.height * 0.5)
        : null;
      if (proj) {
        applyClampedScreenPos(proj.x, proj.y);
      } else {
        applyClampedScreenPos(window.innerWidth / 2, window.innerHeight / 2);
      }
    };

    placeFromStore();

    const unsub = subscribeTextBoxProjectedAnchor((id, sx, sy) => {
      if (id === textbox.id) {
        applyClampedScreenPos(sx, sy);
      }
    });
    window.addEventListener('resize', placeFromStore);
    return () => {
      unsub();
      window.removeEventListener('resize', placeFromStore);
    };
  }, [
    textbox?.id,
    textbox?.x,
    textbox?.y,
    textbox?.height,
    projectWorldToScreen,
    applyClampedScreenPos,
  ]);

  const commitTextAndClose = useCallback(() => {
    if (!textbox) return;
    const finalText = clampTextBoxText(textareaRef.current?.value ?? draftRef.current);
    if (finalText !== textbox.text) {
      updateAnnotation(textbox.id, (prev) =>
        prev.kind === 'textbox' ? { ...prev, text: finalText } : prev
      );
    }
    startEditingTextBox(null);
  }, [textbox, updateAnnotation, startEditingTextBox]);

  // Escape & outside-click handling isolated strictly for the TextBox editor
  useEffect(() => {
    if (!textbox) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        commitTextAndClose();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      commitTextAndClose();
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
  }, [textbox, commitTextAndClose]);

  if (!textbox) return null;

  const fontMeta =
    TEXTBOX_FONT_OPTIONS.find((f) => f.id === textbox.fontFamily) ??
    TEXTBOX_FONT_OPTIONS[0];

  const updateBox = (patch: Partial<TextAnnotation>) => {
    updateAnnotation(textbox.id, (prev) =>
      prev.kind === 'textbox' ? { ...prev, ...patch } : prev
    );
  };

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Edit text annotation"
      onPointerDown={(e) => e.stopPropagation()}
      style={{ position: 'fixed', left: '16px', top: '120px' }}
      className="hud-paper-sheet hud-paper-curl fixed z-50 flex w-[min(22rem,calc(100vw-24px))] max-h-[calc(100vh-24px)] flex-col overflow-hidden rounded-[4px] p-3"
    >
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />

      {/* Header */}
      <div className="relative flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hud-paper-border)]/55 pb-2">
        <span className="font-hud-heading text-xs leading-none text-[var(--hud-ink)]">
          Annotation Text
        </span>
        <div className="flex items-center gap-1.5">
          <span className="font-hud-data text-[11px] font-bold text-[var(--hud-ink-soft)]">
            {draftText.length}/{MAX_TEXTBOX_CHARS}
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => deleteAnnotation(textbox.id)}
            aria-label="Delete text box"
            title="Delete text box"
            className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px] text-[#8E2F25]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={commitTextAndClose}
            aria-label="Save text box"
            title="Done (Esc)"
            className="hud-key flex h-7 items-center gap-1 rounded-[2px] px-2 font-hud-heading text-[11px]"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
        </div>
      </div>

      {/* Scrollable compact body */}
      <div className="relative mt-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
        <textarea
          ref={textareaRef}
          rows={3}
          value={draftText}
          maxLength={MAX_TEXTBOX_CHARS}
          aria-label="Annotation text content"
          placeholder="Type board annotation..."
          onChange={(e) => {
            const clamped = clampTextBoxText(e.target.value);
            setDraftText(clamped);
            draftRef.current = clamped;
          }}
          style={{
            fontFamily: fontMeta.cssFamily,
            fontWeight: textbox.bold ? 700 : 400,
            fontStyle: textbox.italic && fontMeta.supportsItalic ? 'italic' : 'normal',
            textAlign: textbox.align,
            color:
              textbox.bgStyle === 'paper'
                ? textbox.color === '#F4F1EA'
                  ? '#231C16'
                  : textbox.color
                : textbox.color,
            backgroundColor:
              textbox.bgStyle === 'paper'
                ? '#EADBB8'
                : textbox.bgStyle === 'highlight'
                  ? 'rgba(230, 184, 76, 0.3)'
                  : '#1B2D24',
          }}
          className="w-full resize-y rounded-[3px] border border-[var(--hud-ink)]/65 px-2.5 py-1.5 text-base leading-snug focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2B2118]"
        />

        {/* Font + Size row */}
        <div className="flex flex-wrap items-center gap-1">
          {TEXTBOX_FONT_OPTIONS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={textbox.fontFamily === f.id}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => updateBox({ fontFamily: f.id })}
              className="hud-key h-7 rounded-[2px] px-1.5 font-hud-data text-[11px] font-bold"
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Size + Bold/Italic + Align row */}
        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            {SIZE_LABELS.map((sz) => (
              <button
                key={sz.id}
                type="button"
                aria-pressed={textbox.fontSize === sz.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => updateBox({ fontSize: sz.id })}
                className="hud-key h-7 min-w-[26px] rounded-[2px] px-1.5 font-hud-data text-[11px] font-bold"
              >
                {sz.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-pressed={textbox.bold}
              aria-label="Bold"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => updateBox({ bold: !textbox.bold })}
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!fontMeta.supportsItalic}
              aria-pressed={textbox.italic && fontMeta.supportsItalic}
              aria-label="Italic"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => updateBox({ italic: !textbox.italic })}
              className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
            {(['left', 'center', 'right'] as TextBoxAlign[]).map((al) => (
              <button
                key={al}
                type="button"
                aria-pressed={textbox.align === al}
                aria-label={`Align ${al}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => updateBox({ align: al })}
                className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
              >
                {al === 'left' ? (
                  <AlignLeft className="h-3.5 w-3.5" />
                ) : al === 'center' ? (
                  <AlignCenter className="h-3.5 w-3.5" />
                ) : (
                  <AlignRight className="h-3.5 w-3.5" />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Background style + Color row */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            {BG_LABELS.map((bg) => (
              <button
                key={bg.id}
                type="button"
                aria-pressed={textbox.bgStyle === bg.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  updateBox({
                    bgStyle: bg.id,
                    color:
                      bg.id === 'paper' && textbox.color === '#F4F1EA'
                        ? '#231C16'
                        : bg.id !== 'paper' && textbox.color === '#231C16'
                          ? '#F4F1EA'
                          : textbox.color,
                  })
                }
                className="hud-key h-7 rounded-[2px] px-1.5 font-hud-data text-[11px] font-bold"
              >
                {bg.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {DRAWING_COLORS.map((c) => {
              const sel = textbox.color.toUpperCase() === c.hex.toUpperCase();
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={sel}
                  aria-label={`Text colour ${c.label}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => updateBox({ color: c.hex })}
                  className={[
                    'h-5 w-5 rounded-full border',
                    sel
                      ? 'scale-110 border-[#2B2118] ring-2 ring-[#8E2F25]'
                      : 'border-[#5B4735]/70',
                  ].join(' ')}
                  style={{ backgroundColor: c.hex }}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
