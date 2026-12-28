import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Link2, Tag, Trash2, X } from 'lucide-react';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { countRopesForItem, useRopesStore } from '../../store/useRopesStore';
import { deleteBoardSelection } from '../../utils/groupOperations';
import { useViewerStore } from '../../store/useViewerStore';
import { getNoteDimensions } from '../../types/note';
import { getPhotoDimensions } from '../../types/photo';
import { getDocumentStackDimensions } from '../../utils/documentBounds';
import {
  MAX_ROPE_LABEL_CHARS,
  ROPE_COLORS,
  ROPE_COLOR_ORDER,
  ROPE_SLACK_ORDER,
  ROPE_THICKNESS_ORDER,
  type RopeThickness,
  clampRopeLabel,
} from '../../types/rope';
import { buildLiveConnectableSnapshot, makeConnectableKey } from '../../utils/connectables';
import {
  type BadgePlacementSlot,
  ESTIMATED_TOOLBAR_SIZE,
  FLOATING_TOOLBAR_GAP_PX,
  type FloatingToolbarItemKind,
  type ScreenRect,
  computeScreenRectFromPoints,
  getItemToolbarWorldAnchor,
  getRotatedItemCorners,
  resolveFloatingBadgePosition,
  useIsAnyDialogOpen,
} from '../../utils/floatingToolbar';
import { layerSlot, makeLayerKey } from '../../utils/layerOrder';
import { useBoardLayerRanks } from '../../utils/useLayerRanks';
import { computeRopePointAt, computeRopeSag } from '../../utils/ropeGeometry';

const THICKNESS_LABELS: Record<RopeThickness, string> = {
  thin: 'Thin',
  medium: 'Med',
  thick: 'Thick',
};

export function RopeSelectionControls() {
  const ropes = useRopesStore((s) => s.ropes);
  const ropeMode = useRopesStore((s) => s.ropeMode);
  const selectedRopeId = useRopesStore((s) => s.selectedRopeId);
  const editingLabelRopeId = useRopesStore((s) => s.editingLabelRopeId);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const updateRope = useRopesStore((s) => s.updateRope);
  const startEditingRopeLabel = useRopesStore((s) => s.startEditingRopeLabel);
  const finishEditingRopeLabel = useRopesStore((s) => s.finishEditingRopeLabel);
  const cancelEditingRopeLabel = useRopesStore((s) => s.cancelEditingRopeLabel);

  const notes = useNotesStore((s) => s.notes);
  const photos = usePhotosStore((s) => s.photos);
  const bounds = useBoardStore((s) => s.bounds);
  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);

  const rope = !ropeMode && !isViewerOpen && selectedRopeId
    ? ropes.find((r) => r.id === selectedRopeId) ?? null
    : null;
  const isEditingLabel = rope !== null && editingLabelRopeId === rope.id;

  const [draftLabel, setDraftLabel] = useState('');
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 16, top: 140 });
  const containerRef = useRef<HTMLDivElement>(null);
  const labelInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!rope || !isEditingLabel) return;
    setDraftLabel(rope.label);
    const raf = window.requestAnimationFrame(() => {
      labelInputRef.current?.focus();
      labelInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [rope?.id, isEditingLabel]);

  // Save on outside click while label input is open
  useEffect(() => {
    if (!rope || !isEditingLabel) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      finishEditingRopeLabel(rope.id, labelInputRef.current?.value ?? draftLabel);
    };
    const timer = window.setTimeout(() => {
      window.addEventListener('pointerdown', onPointerDown);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [rope?.id, isEditingLabel, draftLabel, finishEditingRopeLabel]);

  useLayoutEffect(() => {
    if (!rope) return;
    const place = () => {
      const snap = buildLiveConnectableSnapshot(
        useNotesStore.getState().notes,
        usePhotosStore.getState().photos,
        useDocumentsStore.getState().pinnedDocs
      );
      const a = snap.anchorsByKey.get(makeConnectableKey(rope.fromKind, rope.fromId));
      const b = snap.anchorsByKey.get(makeConnectableKey(rope.toKind, rope.toId));
      const el = containerRef.current;
      const w = el ? el.offsetWidth : 290;
      const h = el ? el.offsetHeight : 112;

      let screen: { x: number; y: number } | null = null;
      if (a && b && projectWorldToScreen) {
        const sag = computeRopeSag(a.x, a.y, b.x, b.y, rope.slack);
        const mid = computeRopePointAt(a, b, 0.5, sag, a.z, bounds);
        screen = projectWorldToScreen(mid.x, mid.y);
      }

      const idealLeft = screen ? screen.x - w / 2 : window.innerWidth / 2 - w / 2;
      const idealTop = screen ? screen.y - h - 18 : window.innerHeight / 2 - h / 2;
      const maxTop = Math.max(12, window.innerHeight - h - 92);

      setPos({
        left: Math.max(12, Math.min(window.innerWidth - w - 12, idealLeft)),
        top: Math.max(12, Math.min(maxTop, idealTop)),
      });
    };

    place();
    window.addEventListener('resize', place);
    window.addEventListener('pointerup', place);
    window.addEventListener('wheel', place, { passive: true });
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('pointerup', place);
      window.removeEventListener('wheel', place);
    };
  }, [rope, notes, photos, bounds, isEditingLabel, projectWorldToScreen]);

  if (!rope) return null;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Rope controls"
      onPointerDown={(e) => e.stopPropagation()}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      className="hud-paper-sheet hud-paper-curl fixed z-30 w-max max-w-[calc(100vw-24px)] rounded-[4px] p-2.5"
    >
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />
      <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
      <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />

      <div className="relative flex flex-col gap-2">
        {/* Colour swatches + Delete */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5" role="group" aria-label="Rope colour">
            {ROPE_COLOR_ORDER.map((cid) => {
              const cfg = ROPE_COLORS[cid];
              const active = rope.color === cid;
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => updateRope(rope.id, { color: cid })}
                  aria-label={`Rope colour ${cfg.label}`}
                  aria-pressed={active}
                  title={cfg.label}
                  className={[
                    'h-6 w-6 rounded-full border transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2',
                    active
                      ? 'border-2 border-[var(--hud-ink)] ring-2 ring-[var(--hud-brass)]'
                      : 'border-[var(--hud-ink)]/60',
                  ].join(' ')}
                  style={{ backgroundColor: cfg.hex }}
                />
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => deleteBoardSelection([{ kind: 'rope', id: rope.id }])}
            aria-label="Delete rope"
            title="Delete rope (Delete)"
            className="hud-key flex min-h-[28px] items-center justify-center rounded-[2px] border border-[var(--hud-red)]/60 px-2 text-[var(--hud-red)] focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Thickness & Slack toggles + Label button */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1" role="group" aria-label="Rope thickness">
            {ROPE_THICKNESS_ORDER.map((th) => {
              const active = rope.thickness === th;
              return (
                <button
                  key={th}
                  type="button"
                  onClick={() => updateRope(rope.id, { thickness: th })}
                  aria-label={`Rope thickness ${THICKNESS_LABELS[th]}`}
                  aria-pressed={active}
                  className="hud-key min-h-[28px] rounded-[2px] px-2 font-hud-data text-xs font-bold leading-none focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2"
                >
                  {THICKNESS_LABELS[th]}
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-4 w-[1px] bg-[var(--hud-paper-stitch)]/60" />

          <div className="flex items-center gap-1" role="group" aria-label="Rope tension">
            {ROPE_SLACK_ORDER.map((sl) => {
              const active = rope.slack === sl;
              const label = sl === 'slack' ? 'Slack' : 'Taut';
              return (
                <button
                  key={sl}
                  type="button"
                  onClick={() => updateRope(rope.id, { slack: sl })}
                  aria-label={`Rope style ${label}`}
                  aria-pressed={active}
                  className="hud-key min-h-[28px] rounded-[2px] px-2 font-hud-data text-xs font-bold leading-none focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2"
                >
                  {label}
                </button>
              );
            })}
          </div>

          <span aria-hidden="true" className="h-4 w-[1px] bg-[var(--hud-paper-stitch)]/60" />

          <button
            type="button"
            onClick={() => {
              if (isEditingLabel) {
                finishEditingRopeLabel(rope.id, draftLabel);
              } else {
                startEditingRopeLabel(rope.id);
              }
            }}
            aria-label="Edit rope label"
            aria-pressed={isEditingLabel}
            className="hud-key flex min-h-[28px] items-center gap-1 rounded-[2px] px-2 font-hud-data text-xs font-bold leading-none focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2"
          >
            <Tag className="h-3 w-3" />
            <span>Label</span>
          </button>
        </div>

        {/* Inline plain-text paper label editor (max 30 chars) */}
        {isEditingLabel && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <input
              ref={labelInputRef}
              type="text"
              value={draftLabel}
              maxLength={MAX_ROPE_LABEL_CHARS}
              aria-label="Rope label text"
              placeholder="Write string tag..."
              onChange={(e) => setDraftLabel(clampRopeLabel(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  finishEditingRopeLabel(rope.id, draftLabel);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopImmediatePropagation();
                  cancelEditingRopeLabel();
                }
              }}
              className="min-w-0 flex-1 rounded-[2px] border border-[var(--hud-ink)]/60 bg-[var(--hud-input-bg)] px-2 py-1 font-hud-data text-sm font-semibold text-[var(--hud-ink)] focus:border-[var(--hud-ink)] focus:outline-none"
            />
            <span className="font-hud-data text-[11px] font-bold text-[var(--hud-ink-soft)]">
              {draftLabel.length}/{MAX_ROPE_LABEL_CHARS}
            </span>
            <button
              type="button"
              onClick={() => finishEditingRopeLabel(rope.id, draftLabel)}
              aria-label="Save rope label"
              className="hud-key flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px]"
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={cancelEditingRopeLabel}
              aria-label="Cancel rope label edit"
              className="hud-key flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function SelectedItemRopeBadge() {
  const ropeMode = useRopesStore((s) => s.ropeMode);
  const ropes = useRopesStore((s) => s.ropes);
  const selectedNoteId = useNotesStore((s) => s.selectedNoteId);
  const editingNoteId = useNotesStore((s) => s.editingNoteId);
  const notes = useNotesStore((s) => s.notes);
  const selectedPhotoId = usePhotosStore((s) => s.selectedPhotoId);
  const editingCaptionPhotoId = usePhotosStore((s) => s.editingCaptionPhotoId);
  const photos = usePhotosStore((s) => s.photos);
  const selectedDocumentId = useDocumentsStore((s) => s.selectedDocumentId);
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const projectWorldToScreen = useCameraStore((s) => s.projectWorldToScreen);
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const isAnyDialogOpen = useIsAnyDialogOpen();

  const { ranksByKey, totalCount } = useBoardLayerRanks();

  const badgeRef = useRef<HTMLDivElement>(null);
  const previousSlotRef = useRef<BadgePlacementSlot | null>(null);
  const lastTransformRef = useRef<string>('');

  const selectedNote =
    !ropeMode && !isViewerOpen && !isAnyDialogOpen && selectedNoteId && editingNoteId === null
      ? notes.find((n) => n.id === selectedNoteId) ?? null
      : null;
  const selectedPhoto =
    !ropeMode &&
    !isViewerOpen &&
    !isAnyDialogOpen &&
    !selectedNote &&
    selectedPhotoId &&
    editingCaptionPhotoId === null
      ? photos.find((p) => p.id === selectedPhotoId) ?? null
      : null;
  const selectedDoc =
    !ropeMode &&
    !isViewerOpen &&
    !isAnyDialogOpen &&
    !selectedNote &&
    !selectedPhoto &&
    selectedDocumentId
      ? pinnedDocs.find((d) => d.id === selectedDocumentId) ?? null
      : null;

  const targetItem = selectedNote
    ? {
        kind: 'note' as FloatingToolbarItemKind,
        id: selectedNote.id,
        x: selectedNote.x,
        y: selectedNote.y,
        rotation: selectedNote.rotation,
        width: getNoteDimensions(selectedNote.noteSize).width,
        height: getNoteDimensions(selectedNote.noteSize).height,
      }
    : selectedPhoto
      ? {
          kind: 'photo' as FloatingToolbarItemKind,
          id: selectedPhoto.id,
          x: selectedPhoto.x,
          y: selectedPhoto.y,
          rotation: selectedPhoto.rotation,
          width: getPhotoDimensions(selectedPhoto.width, selectedPhoto.aspect).width,
          height: getPhotoDimensions(selectedPhoto.width, selectedPhoto.aspect).height,
        }
      : selectedDoc
        ? {
            kind: 'document' as FloatingToolbarItemKind,
            id: selectedDoc.id,
            x: selectedDoc.x,
            y: selectedDoc.y,
            rotation: selectedDoc.rotation,
            width: getDocumentStackDimensions(
              selectedDoc.width,
              selectedDoc.firstPageAspect
            ).width,
            height: getDocumentStackDimensions(
              selectedDoc.width,
              selectedDoc.firstPageAspect
            ).height,
          }
        : null;

  const count = targetItem
    ? countRopesForItem(ropes, targetItem.kind, targetItem.id)
    : 0;

  const targetKind = targetItem?.kind ?? null;
  const targetId = targetItem?.id ?? null;
  const targetX = targetItem?.x ?? 0;
  const targetY = targetItem?.y ?? 0;
  const targetRot = targetItem?.rotation ?? 0;
  const targetW = targetItem?.width ?? 0;
  const targetH = targetItem?.height ?? 0;
  const targetZ =
    targetKind && targetId
      ? layerSlot(
          ranksByKey.get(makeLayerKey(targetKind, targetId)) ?? 0,
          targetKind,
          totalCount
        ).z
      : undefined;

  // Reset slot hysteresis whenever the selected item changes
  useEffect(() => {
    previousSlotRef.current = null;
    lastTransformRef.current = '';
  }, [targetKind, targetId]);

  useLayoutEffect(() => {
    const el = badgeRef.current;
    if (!targetKind || !targetId || !projectWorldToScreen || !el) {
      return;
    }

    let rafId = 0;
    const place = () => {
      const node = badgeRef.current;
      if (!node) return;

      const corners = getRotatedItemCorners(
        targetX,
        targetY,
        targetW,
        targetH,
        targetRot
      );
      const pTL = projectWorldToScreen(corners.topLeft.x, corners.topLeft.y, targetZ);
      const pTR = projectWorldToScreen(corners.topRight.x, corners.topRight.y, targetZ);
      const pBL = projectWorldToScreen(corners.bottomLeft.x, corners.bottomLeft.y, targetZ);
      const pBR = projectWorldToScreen(corners.bottomRight.x, corners.bottomRight.y, targetZ);

      if (!pTL || !pTR || !pBL || !pBR) {
        if (lastTransformRef.current !== 'hidden') {
          lastTransformRef.current = 'hidden';
          node.style.opacity = '0';
          node.style.visibility = 'hidden';
        }
        return;
      }

      const itemBoundsRect = computeScreenRectFromPoints([pTL, pTR, pBL, pBR]);
      const itemTopLeft = itemBoundsRect
        ? { x: itemBoundsRect.left, y: itemBoundsRect.top }
        : pTL;
      const itemBottomLeft = itemBoundsRect
        ? { x: itemBoundsRect.left, y: itemBoundsRect.bottom }
        : pBL;
      const itemBottomRight = itemBoundsRect
        ? { x: itemBoundsRect.right, y: itemBoundsRect.bottom }
        : pBR;

      // Anchor measured live toolbar dimensions directly onto the current-frame projected
      // world anchor so Drei <Html>'s separate useFrame update never causes 1-frame lag/overlap.
      const anchor = getItemToolbarWorldAnchor(
        targetKind,
        targetX,
        targetY,
        targetW,
        targetH,
        targetRot
      );
      const anchorScreen = projectWorldToScreen(
        anchor.x,
        anchor.y,
        (targetZ ?? 0) + anchor.localZ
      );

      const avoidRects: ScreenRect[] = [];
      const toolbarEls = document.querySelectorAll<HTMLElement>(
        '[data-beboard-item-toolbar="true"]'
      );

      if (toolbarEls.length === 1) {
        const rect = toolbarEls[0].getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          if (anchorScreen) {
            avoidRects.push({
              left: anchorScreen.x - rect.width / 2,
              top: anchorScreen.y - rect.height / 2,
              right: anchorScreen.x + rect.width / 2,
              bottom: anchorScreen.y + rect.height / 2,
            });
          } else {
            avoidRects.push({
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
            });
          }
        }
      } else {
        toolbarEls.forEach((tbEl) => {
          const rect = tbEl.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            avoidRects.push({
              left: rect.left,
              top: rect.top,
              right: rect.right,
              bottom: rect.bottom,
            });
          }
        });
        if (anchorScreen) {
          // Frame-0 / transition prediction before Drei's async createRoot finishes mounting <Html>
          const est = ESTIMATED_TOOLBAR_SIZE[targetKind];
          avoidRects.push({
            left: anchorScreen.x - est.width / 2,
            top: anchorScreen.y - est.height / 2,
            right: anchorScreen.x + est.width / 2,
            bottom: anchorScreen.y + est.height / 2,
          });
        }
      }

      const badgeWidth = node.offsetWidth || 108;
      const badgeHeight = node.offsetHeight || 24;
      const marginBottom = window.innerWidth < 800 ? 128 : 96;

      const next = resolveFloatingBadgePosition({
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        badgeWidth,
        badgeHeight,
        itemTopLeft,
        itemBottomLeft,
        itemBottomRight,
        itemBoundsRect,
        avoidRects,
        previousSlot: previousSlotRef.current,
        hysteresisPx: 4,
        gap: FLOATING_TOOLBAR_GAP_PX,
        marginX: 12,
        marginTop: 12,
        marginBottom,
      });

      previousSlotRef.current = next.slot;
      const key = `${next.left},${next.top}`;
      if (lastTransformRef.current !== key) {
        lastTransformRef.current = key;
        node.style.transform = `translate3d(${next.left}px, ${next.top}px, 0)`;
        node.style.opacity = '1';
        node.style.visibility = 'visible';
      }
    };

    const tick = () => {
      place();
      rafId = window.requestAnimationFrame(tick);
    };

    place();
    rafId = window.requestAnimationFrame(tick);
    window.addEventListener('resize', place);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', place);
    };
  }, [
    targetKind,
    targetId,
    targetX,
    targetY,
    targetRot,
    targetW,
    targetH,
    targetZ,
    count,
    projectWorldToScreen,
  ]);

  if (!targetItem) return null;

  return (
    <div
      ref={badgeRef}
      role="status"
      aria-label={`Connected ropes: ${count}`}
      data-beboard-rope-badge="true"
      style={{
        left: 0,
        top: 0,
        transform: 'translate3d(-9999px, -9999px, 0)',
        opacity: 0,
        visibility: 'hidden',
        willChange: 'transform',
      }}
      className="hud-paper-sheet pointer-events-none fixed z-[19] flex items-center gap-1 whitespace-nowrap rounded-[3px] border border-[var(--hud-ink)]/75 px-2 py-0.5 shadow-[0_3px_8px_rgba(0,0,0,0.4)]"
    >
      <Link2 className="h-3 w-3 shrink-0 text-[var(--hud-red)]" />
      <span className="font-hud-data text-xs font-bold text-[var(--hud-ink)]">
        Connected: {count}
      </span>
    </div>
  );
}

export function RopeStatusToast() {
  const statusMessage = useRopesStore((s) => s.statusMessage);
  const setStatusMessage = useRopesStore((s) => s.setStatusMessage);

  useEffect(() => {
    if (!statusMessage) return;
    const t = window.setTimeout(() => setStatusMessage(null), 4000);
    return () => window.clearTimeout(t);
  }, [statusMessage, setStatusMessage]);

  if (!statusMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="hud-paper-sheet hud-paper-curl fixed right-4 top-16 z-50 flex max-w-[min(22rem,calc(100vw-24px))] items-center gap-2 rounded-[4px] border border-[var(--hud-red)] px-3 py-2 shadow-[0_8px_18px_rgba(0,0,0,0.55)]"
    >
      <span className="font-hud-data text-sm font-bold text-[var(--hud-red)]">
        {statusMessage}
      </span>
      <button
        type="button"
        onClick={() => setStatusMessage(null)}
        aria-label="Dismiss rope message"
        className="hud-key flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px]"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
