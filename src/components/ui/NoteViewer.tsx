import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { useNotesStore } from '../../store/useNotesStore';
import { useViewerStore } from '../../store/useViewerStore';
import { NOTE_PALETTE } from '../../types/note';
import { ensureNoteFontLoaded, renderNotePreviewToCanvas } from '../../utils/noteTextures';
import { computeNoteViewerBoxSize } from '../../utils/viewerMath';
import { ViewerModal } from './ViewerModal';

export function NoteViewer() {
  const activeViewer = useViewerStore((s) => s.activeViewer);
  const forceCloseViewerImmediate = useViewerStore((s) => s.forceCloseViewerImmediate);
  const notes = useNotesStore((s) => s.notes);
  const startEditing = useNotesStore((s) => s.startEditing);

  const note =
    activeViewer?.kind === 'note'
      ? notes.find((n) => n.id === activeViewer.id) ?? null
      : null;

  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1200,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxPx = computeNoteViewerBoxSize(viewport.w, viewport.h - 90);

  useEffect(() => {
    if (!note || !canvasRef.current) return;
    let cancelled = false;
    const canvas = canvasRef.current;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const pxSize = Math.round(boxPx * dpr);
    canvas.width = pxSize;
    canvas.height = pxSize;

    const desc = {
      text: note.text,
      color: note.color,
      fontFamily: note.fontFamily,
      textSize: note.textSize,
      bold: note.bold,
      italic: note.italic,
      textColor: note.textColor,
      runs: note.runs,
      blocks: note.blocks,
      align: note.align,
      noteSize: note.noteSize,
      canvasSize: pxSize,
      hideText: false,
    };

    renderNotePreviewToCanvas(canvas, desc);
    void ensureNoteFontLoaded(note.fontFamily, note.bold, note.italic).then(() => {
      if (!cancelled && canvasRef.current === canvas) {
        renderNotePreviewToCanvas(canvas, desc);
      }
    });

    return () => {
      cancelled = true;
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [note, boxPx]);

  if (!note) return null;

  const palette = NOTE_PALETTE[note.color];
  const noteTitle =
    note.text.trim().split('\n')[0]?.slice(0, 48) || 'Sticky Note';

  const handleSwitchToEdit = () => {
    const id = note.id;
    forceCloseViewerImmediate();
    startEditing(id);
  };

  return (
    <ViewerModal
      ariaLabel={`Sticky note viewer: ${noteTitle}`}
      title={`Sticky Note · ${noteTitle}`}
      headerActions={
        <button
          type="button"
          onClick={handleSwitchToEdit}
          aria-label="Edit sticky note"
          className="hud-key flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-[3px] px-3 font-hud-heading text-xs"
        >
          <Pencil className="h-4 w-4" />
          <span>Edit</span>
        </button>
      }
    >
      {/* Straight, sharp physical sticky note card with matching colour, curl & push-pin */}
      <div
        style={{
          width: `${boxPx}px`,
          height: `${boxPx}px`,
          backgroundColor: palette.paper,
        }}
        className="relative overflow-hidden rounded-[2px] rounded-br-[22px] border border-[var(--hud-ink)]/30 shadow-[0_22px_50px_rgba(0,0,0,0.55),inset_0_-10px_22px_rgba(43,33,24,0.08)]"
      >
        <canvas
          ref={canvasRef}
          style={{ width: `${boxPx}px`, height: `${boxPx}px` }}
          className="block h-full w-full"
        />

        {/* Top center push-pin matching note colour */}
        <span
          aria-hidden="true"
          style={{ backgroundColor: palette.pin }}
          className="pointer-events-none absolute left-1/2 top-2.5 h-5 w-5 -translate-x-1/2 rounded-full border-2 border-[var(--hud-ink)]/45 shadow-[0_3px_6px_rgba(0,0,0,0.45)]"
        />

        {/* Subtle physical curled corner shading */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 right-0 h-8 w-8 bg-gradient-to-tl from-[#2B2118]/20 via-[#2B2118]/6 to-transparent"
        />
      </div>
    </ViewerModal>
  );
}
