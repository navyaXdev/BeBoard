import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { useNotesStore } from '../../store/useNotesStore';
import { useCameraStore } from '../../store/useCameraStore';
import {
  MAX_NOTE_CHARS,
  NOTE_COLOR_ORDER,
  NOTE_PALETTE,
} from '../../types/note';

export function NoteEditorOverlay() {
  const editingNoteId = useNotesStore((s) => s.editingNoteId);
  const notes = useNotesStore((s) => s.notes);
  const finishEditing = useNotesStore((s) => s.finishEditing);
  const updateNoteText = useNotesStore((s) => s.updateNoteText);
  const updateNoteColor = useNotesStore((s) => s.updateNoteColor);
  const deleteNote = useNotesStore((s) => s.deleteNote);

  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const note = editingNoteId
    ? notes.find((n) => n.id === editingNoteId) ?? null
    : null;

  const [draft, setDraft] = useState('');
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 16, top: 80 });
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Sync draft & focus cursor at end when entering edit mode
  useEffect(() => {
    if (!note) return;
    setDraft(note.text);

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

  // Position overlay near the note in screen coordinates, strictly clamped inside the viewport
  useLayoutEffect(() => {
    if (!note) return;

    const placeOverlay = () => {
      const el = containerRef.current;
      const width = el ? el.offsetWidth : 280;
      const height = el ? el.offsetHeight : 230;
      const margin = 12;

      const projected = projectWorldToScreen
        ? projectWorldToScreen(note.x, note.y)
        : null;
      const targetX = projected ? projected.x - width / 2 : window.innerWidth / 2 - width / 2;
      const targetY = projected ? projected.y - height / 2 : window.innerHeight / 2 - height / 2;

      setPos({
        left: Math.max(margin, Math.min(window.innerWidth - width - margin, targetX)),
        top: Math.max(margin, Math.min(window.innerHeight - height - margin, targetY)),
      });
    };

    placeOverlay();
    window.addEventListener('resize', placeOverlay);
    return () => window.removeEventListener('resize', placeOverlay);
  }, [note?.id, note?.x, note?.y, projectWorldToScreen]);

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

  // Clicking outside the editor finishes editing and saves (or deletes if empty)
  useEffect(() => {
    if (!note) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      finishEditing(note.id, textareaRef.current?.value ?? draft);
    };

    // Delay registration slightly so the opening click on "Note" button doesn't immediately close it
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown);
    }, 0);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [note?.id, draft, finishEditing]);

  if (!note) return null;

  const palette = NOTE_PALETTE[note.color];

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Edit sticky note"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        backgroundColor: palette.paper,
      }}
      className="fixed z-40 w-[min(18.5rem,calc(100vw-24px))] rounded-[4px] border-2 border-[var(--hud-ink)] p-3 shadow-[0_14px_30px_rgba(0,0,0,0.62)]"
    >
      {/* Colour picker + Delete */}
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--hud-ink)]/20 pb-2">
        <div
          role="radiogroup"
          aria-label="Sticky note colour"
          className="flex items-center gap-1.5"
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
                onClick={() => {
                  updateNoteColor(note.id, c);
                  textareaRef.current?.focus();
                }}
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

        <button
          type="button"
          onClick={() => deleteNote(note.id)}
          aria-label="Delete sticky note"
          className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
        >
          <Trash2 className="h-3.5 w-3.5 text-[#8E2F25]" />
        </button>
      </div>

      {/* Real textarea (>= 16px text for crisp legibility and no mobile auto-zoom) */}
      <textarea
        ref={textareaRef}
        value={draft}
        maxLength={MAX_NOTE_CHARS}
        rows={5}
        placeholder="Write investigation note..."
        onChange={(e) => {
          const val = e.target.value.slice(0, MAX_NOTE_CHARS);
          setDraft(val);
          updateNoteText(note.id, val);
        }}
        style={{ color: palette.ink }}
        className="w-full resize-none rounded-[2px] border border-[var(--hud-ink)]/30 bg-white/30 p-2 font-hud-note text-[18px] leading-snug placeholder:text-[#2B2118]/45 focus:border-[var(--hud-ink)] focus:outline-none"
      />

      {/* Footer: counter & Save */}
      <div className="mt-2 flex items-center justify-between">
        <span className="font-hud-data text-xs font-bold text-[#2B2118]/75">
          {draft.length} / {MAX_NOTE_CHARS}
        </span>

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
  );
}
