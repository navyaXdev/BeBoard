import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Copy,
  Italic,
  Trash2,
} from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useNotesStore } from '../../store/useNotesStore';
import {
  MAX_NOTE_CHARS,
  NOTE_ALIGN_ORDER,
  NOTE_COLOR_ORDER,
  NOTE_FONT_ORDER,
  NOTE_FONTS,
  NOTE_PALETTE,
  NOTE_SIZE_ORDER,
  NOTE_TEXT_COLOR_ORDER,
  NOTE_TEXT_COLORS,
  NOTE_TEXT_SIZES,
  getEffectiveFontStyle,
} from '../../types/note';
import { computeNoteTextLayout } from '../../utils/noteTextLayout';

interface BarTooltip {
  text: string;
  anchorRect: DOMRect;
}

export function NoteEditorOverlay() {
  const editingNoteId = useNotesStore((s) => s.editingNoteId);
  const notes = useNotesStore((s) => s.notes);
  const finishEditing = useNotesStore((s) => s.finishEditing);
  const updateNote = useNotesStore((s) => s.updateNote);
  const duplicateNote = useNotesStore((s) => s.duplicateNote);
  const deleteNote = useNotesStore((s) => s.deleteNote);

  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const note = editingNoteId
    ? notes.find((n) => n.id === editingNoteId) ?? null
    : null;

  const [draft, setDraft] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tooltip, setTooltip] = useState<BarTooltip | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 16, top: 80 });

  const wrapperRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const measureCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  // Sync draft & focus cursor at end when entering edit mode for a note
  useEffect(() => {
    if (!note) return;
    setDraft(note.text);
    setConfirmDelete(false);
    setTooltip(null);

    const id = window.requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        const len = ta.value.length;
        ta.setSelectionRange(len, len);
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [note?.id]);

  // Keep wrapper (formatting bar + textarea card) strictly inside the viewport
  useLayoutEffect(() => {
    if (!note) return;

    const placeOverlay = () => {
      const el = wrapperRef.current;
      const width = el ? el.offsetWidth : 340;
      const height = el ? el.offsetHeight : 330;
      const margin = 12;

      const projected = projectWorldToScreen
        ? projectWorldToScreen(note.x, note.y)
        : null;
      const targetX = projected
        ? projected.x - width / 2
        : window.innerWidth / 2 - width / 2;
      const targetY = projected
        ? projected.y - height * 0.62
        : window.innerHeight / 2 - height / 2;

      setPos({
        left: Math.max(margin, Math.min(window.innerWidth - width - margin, targetX)),
        top: Math.max(margin, Math.min(window.innerHeight - height - margin, targetY)),
      });
    };

    placeOverlay();
    window.addEventListener('resize', placeOverlay);
    return () => window.removeEventListener('resize', placeOverlay);
  }, [note?.id, note?.x, note?.y, note?.noteSize, confirmDelete, projectWorldToScreen]);

  // Direct DOM keydown on textarea so Escape ONLY finishes editing and never triggers ViewsPopover or other handlers
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta || !note) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        finishEditing(note.id, ta.value);
      }
    };

    ta.addEventListener('keydown', onKeyDown);
    return () => ta.removeEventListener('keydown', onKeyDown);
  }, [note?.id, finishEditing]);

  // Outside-click rule: treat the formatting bar, textarea, and the edited 3D note itself as INSIDE.
  // Clicking any formatting control or the edited note never ends editing.
  useEffect(() => {
    if (!note) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (wrapperRef.current?.contains(target)) return;
      if ((e as PointerEvent & { __beboardEditingNote?: boolean }).__beboardEditingNote) {
        return;
      }
      finishEditing(note.id, textareaRef.current?.value ?? draft);
    };

    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [note?.id, draft, finishEditing]);

  // Compute real fit & "text reduced" status without redrawing 3D textures while typing
  const textLayout = useMemo(() => {
    if (!note) {
      return { fontSizePx: 22, targetSizePx: 22, lines: [], reduced: false };
    }
    const fontCfg = NOTE_FONTS[note.fontFamily];
    const eff = getEffectiveFontStyle(note.fontFamily, note.bold, note.italic);

    if (typeof document !== 'undefined' && !measureCtxRef.current) {
      const c = document.createElement('canvas');
      measureCtxRef.current = c.getContext('2d');
    }

    return computeNoteTextLayout({
      text: draft,
      textSize: note.textSize,
      noteSize: note.noteSize,
      fontFamily: note.fontFamily,
      measureWidth: (segment, px) => {
        const ctx = measureCtxRef.current;
        if (!ctx) return segment.length * px * 0.48;
        ctx.font = `${eff.style} ${eff.weight} ${px}px ${fontCfg.cssFamily}`;
        return ctx.measureText(segment).width;
      },
    });
  }, [
    draft,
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
  const inkHex = NOTE_TEXT_COLORS[note.textColor].hex;

  // Map canvas layout size to readable textarea preview (>= 16px at every zoom level)
  const previewFontPx = Math.max(16, Math.round(textLayout.fontSizePx * 0.62));

  const patchNote = (patch: Parameters<typeof updateNote>[1]) => {
    const currentBounds = useBoardStore.getState().bounds;
    updateNote(note.id, patch, currentBounds);
    // Keep textarea focused & selection intact
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const keepSelectionOnMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const showTip = (text: string, el: HTMLElement) => {
    setTooltip({ text, anchorRect: el.getBoundingClientRect() });
  };
  const hideTip = () => setTooltip(null);

  const handleDuplicate = () => {
    const currentBounds = useBoardStore.getState().bounds;
    duplicateNote(note.id, currentBounds, draft);
  };

  const handleDeleteClick = () => {
    if (draft.trim().length === 0) {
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
      className="fixed z-40 flex w-[min(34rem,calc(100vw-24px))] flex-col items-center gap-2"
    >
      {/* Floating paper tooltip for formatting bar buttons */}
      {tooltip && (
        <div
          role="tooltip"
          style={{
            left: `${Math.max(12, Math.min(window.innerWidth - 180, tooltip.anchorRect.left))}px`,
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
        className="hud-paper-sheet hud-paper-curl relative max-h-[36vh] w-full overflow-y-auto rounded-[4px] px-2.5 py-2"
      >
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />
        <span aria-hidden="true" className="hud-brass-rivet absolute left-1 top-1" />
        <span aria-hidden="true" className="hud-brass-rivet absolute right-1 top-1" />

        <div className="relative flex flex-wrap items-center gap-x-2 gap-y-1.5">
          {/* Group 1: Text Size (S, M, L, XL, Auto) */}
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

          {/* Group 4: Text Colour */}
          <div className="flex items-center gap-1" aria-label="Text colour">
            {NOTE_TEXT_COLOR_ORDER.map((tcId) => {
              const tc = NOTE_TEXT_COLORS[tcId];
              const active = note.textColor === tcId;
              return (
                <button
                  key={tcId}
                  type="button"
                  onMouseDown={keepSelectionOnMouseDown}
                  onMouseEnter={(e) => showTip(`Text colour: ${tc.label}`, e.currentTarget)}
                  onMouseLeave={hideTip}
                  onFocus={(e) => showTip(`Text colour: ${tc.label}`, e.currentTarget)}
                  onBlur={hideTip}
                  onClick={() => patchNote({ textColor: tcId })}
                  aria-pressed={active}
                  aria-label={`Text colour ${tc.label}`}
                  className="hud-key flex h-[30px] w-[30px] items-center justify-center rounded-[2px]"
                >
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: tc.hex }}
                    className={[
                      'h-3.5 w-3.5 rounded-full border',
                      active ? 'border-[#EADBB8]' : 'border-[#2B2118]/45',
                    ].join(' ')}
                  />
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-5 w-[1.5px] bg-[var(--hud-paper-stitch)]" />

          {/* Group 5: Alignment */}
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

          {/* Group 6: Note Size (Small, Medium, Large) */}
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

          {/* Group 7: Duplicate & Delete */}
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
        </div>
      </div>

      {/* Main Sticky Note Editor Card */}
      <div
        style={{ backgroundColor: palette.paper }}
        className="w-[min(19.5rem,calc(100vw-24px))] rounded-[4px] border-2 border-[var(--hud-ink)] p-3 shadow-[0_14px_30px_rgba(0,0,0,0.62)]"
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

        {/* Live-preview textarea (does NOT redraw 3D texture on keystroke) */}
        <textarea
          ref={textareaRef}
          value={draft}
          maxLength={MAX_NOTE_CHARS}
          rows={5}
          placeholder="Write investigation note..."
          onChange={(e) => {
            setDraft(e.target.value.slice(0, MAX_NOTE_CHARS));
          }}
          style={{
            color: inkHex,
            fontFamily: fontCfg.cssFamily,
            fontWeight: effStyle.weight,
            fontStyle: effStyle.style,
            fontSize: `${previewFontPx}px`,
            textAlign: note.align,
          }}
          className="note-preview-textarea w-full resize-none rounded-[2px] border border-[var(--hud-ink)]/30 bg-white/30 p-2 leading-snug placeholder:text-[#2B2118]/45 focus:border-[var(--hud-ink)] focus:outline-none"
        />

        {/* Footer: counter, "text reduced" badge, and Done button */}
        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-hud-data text-xs font-bold text-[#2B2118]/75">
              {draft.length} / {MAX_NOTE_CHARS}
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
            onClick={() => finishEditing(note.id, draft)}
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
