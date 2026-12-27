import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { useCameraStore } from '../../store/useCameraStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { deleteBoardSelection } from '../../utils/groupOperations';
import { MAX_PHOTO_CAPTION_CHARS, getPhotoDimensions } from '../../types/photo';
import { clampPhotoCaption } from '../../utils/photoBounds';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog';

export function PhotoCaptionOverlay() {
  const editingId = usePhotosStore((s) => s.editingCaptionPhotoId);
  const photos = usePhotosStore((s) => s.photos);
  const finishCaptionEditing = usePhotosStore((s) => s.finishCaptionEditing);
  const cancelCaptionEditing = usePhotosStore((s) => s.cancelCaptionEditing);
  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const photo = editingId ? photos.find((p) => p.id === editingId) ?? null : null;
  const [caption, setCaption] = useState('');
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 16, top: 200 });

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!photo) return;
    setCaption(photo.caption);
    const id = window.requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [photo?.id]);

  useLayoutEffect(() => {
    if (!photo) return;
    const place = () => {
      const dims = getPhotoDimensions(photo.width, photo.aspect);
      const el = containerRef.current;
      const w = el ? el.offsetWidth : 280;
      const h = el ? el.offsetHeight : 86;
      const projected = projectWorldToScreen
        ? projectWorldToScreen(photo.x, photo.y - dims.height / 2)
        : null;
      const idealLeft = projected ? projected.x - w / 2 : window.innerWidth / 2 - w / 2;
      const idealTop = projected ? projected.y + 12 : window.innerHeight / 2 - h / 2;
      setPos({
        left: Math.max(12, Math.min(window.innerWidth - w - 12, idealLeft)),
        top: Math.max(12, Math.min(window.innerHeight - h - 12, idealTop)),
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [photo?.id, photo?.x, photo?.y, photo?.width, photo?.aspect, projectWorldToScreen]);

  // Escape cancels only caption editing; outside-click saves
  useEffect(() => {
    if (!photo) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      finishCaptionEditing(photo.id, inputRef.current?.value ?? caption);
    };
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [photo?.id, caption, finishCaptionEditing]);

  if (!photo) return null;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Edit photo caption"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="hud-paper-sheet hud-paper-curl fixed z-40 w-[min(19rem,calc(100vw-24px))] rounded-[4px] p-2.5"
    >
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />
      <div className="relative flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="font-hud-heading text-xs text-[var(--hud-ink)]">
            Photo Caption
          </span>
          <span className="font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
            {caption.length} / {MAX_PHOTO_CAPTION_CHARS}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            ref={inputRef}
            type="text"
            value={caption}
            maxLength={MAX_PHOTO_CAPTION_CHARS}
            aria-label="Photo caption"
            placeholder="Write evidence caption..."
            onChange={(e) => setCaption(clampPhotoCaption(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                finishCaptionEditing(photo.id, caption);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                cancelCaptionEditing();
              }
            }}
            className="min-w-0 flex-1 rounded-[2px] border border-[var(--hud-ink)]/60 bg-[var(--hud-input-bg)] px-2 py-1.5 font-hud-data text-sm font-semibold text-[var(--hud-ink)] focus:border-[var(--hud-ink)] focus:outline-none"
          />

          <button
            type="button"
            onClick={() => finishCaptionEditing(photo.id, caption)}
            aria-label="Save caption"
            className="hud-key flex min-h-[34px] items-center justify-center rounded-[2px] px-2"
          >
            <Check className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={cancelCaptionEditing}
            aria-label="Cancel caption edit"
            className="hud-key flex min-h-[34px] items-center justify-center rounded-[2px] px-2"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function PhotoDeleteDialog() {
  const confirmId = usePhotosStore((s) => s.confirmDeletePhotoId);
  const photos = usePhotosStore((s) => s.photos);
  const requestDeleteConfirm = usePhotosStore((s) => s.requestDeleteConfirm);

  const photo = confirmId ? photos.find((p) => p.id === confirmId) ?? null : null;

  return (
    <ConfirmDeleteDialog
      isOpen={photo !== null}
      zIndexClass="z-50"
      iconVariant="warning"
      heading="Remove Photo From Board?"
      itemLabel={photo?.caption ? `"${photo.caption}"` : 'Untitled evidence photo'}
      description="This removes the pinned photo and any connecting strings attached to it."
      warningText={
        photo ? 'You can undo this removal with Ctrl+Z or the Undo toast.' : null
      }
      confirmLabel="Remove Photo"
      confirmPendingLabel="Removing..."
      confirmAriaLabel="Confirm delete photo"
      cancelAriaLabel="Cancel delete photo"
      onCancel={() => requestDeleteConfirm(null)}
      onConfirm={() => {
        if (photo) {
          deleteBoardSelection([{ kind: 'photo', id: photo.id }]);
        }
      }}
    />
  );
}

export function PhotoStatusToast() {
  const statusMessage = usePhotosStore((s) => s.statusMessage);
  const setStatusMessage = usePhotosStore((s) => s.setStatusMessage);

  useEffect(() => {
    if (!statusMessage) return;
    const t = window.setTimeout(() => setStatusMessage(null), 5000);
    return () => window.clearTimeout(t);
  }, [statusMessage, setStatusMessage]);

  if (!statusMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="hud-paper-sheet hud-paper-curl fixed right-4 top-4 z-50 flex max-w-[min(22rem,calc(100vw-24px))] items-center gap-2 rounded-[4px] border border-[var(--hud-red)] px-3 py-2 shadow-[0_8px_18px_rgba(0,0,0,0.55)]"
    >
      <span className="font-hud-data text-sm font-bold text-[var(--hud-red)]">
        {statusMessage}
      </span>
      <button
        type="button"
        onClick={() => setStatusMessage(null)}
        aria-label="Dismiss photo message"
        className="hud-key flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
