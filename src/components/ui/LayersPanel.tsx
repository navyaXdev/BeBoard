import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronsDown,
  ChevronsUp,
  FileText,
  GripVertical,
  Image as ImageIcon,
  Layers,
  MoveUpRight,
  PenTool,
  Redo2,
  Shapes,
  StickyNote,
  Type as TypeIcon,
  Undo2,
  X,
} from 'lucide-react';
import { useArrowsStore } from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useLayerHistoryStore } from '../../store/useLayerHistoryStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';
import { useViewerStore } from '../../store/useViewerStore';
import {
  type LayerItemKind,
  type LayerItemRef,
  clearOtherLayerSelections,
  makeLayerKey,
} from '../../utils/layerOrder';
import {
  LAYER_PANEL_ROW_HEIGHT,
  type LayersPanelRow,
  buildLayersPanelRows,
  computeLayerListWindow,
  computePanelDropMoveOp,
} from '../../utils/layersPanelModel';

function renderKindIcon(kind: LayerItemKind) {
  switch (kind) {
    case 'note':
      return <StickyNote className="h-3.5 w-3.5 shrink-0" />;
    case 'photo':
      return <ImageIcon className="h-3.5 w-3.5 shrink-0" />;
    case 'document':
      return <FileText className="h-3.5 w-3.5 shrink-0" />;
    case 'textbox':
      return <TypeIcon className="h-3.5 w-3.5 shrink-0" />;
    case 'shape':
      return <Shapes className="h-3.5 w-3.5 shrink-0" />;
    case 'annotation':
      return <PenTool className="h-3.5 w-3.5 shrink-0" />;
    case 'arrow':
      return <MoveUpRight className="h-3.5 w-3.5 shrink-0" />;
  }
}

function selectLayerRowItem(kind: LayerItemKind, id: string): void {
  clearOtherLayerSelections(kind);
  useRopesStore.getState().selectRope(null);

  switch (kind) {
    case 'note':
      useNotesStore.getState().selectNote(id);
      break;
    case 'photo':
      usePhotosStore.getState().selectPhoto(id);
      break;
    case 'document':
      useDocumentsStore.getState().selectDocument(id);
      break;
    case 'textbox':
      useTextBoxesStore.getState().selectTextBox(id);
      break;
    case 'shape':
      useShapesStore.getState().selectShape(id);
      break;
    case 'arrow':
      useArrowsStore.getState().selectArrow(id);
      break;
    case 'annotation':
      useDrawingsStore.getState().selectStroke(id);
      break;
  }
}

interface DragState {
  kind: LayerItemKind;
  id: string;
  label: string;
  fromUiIdx: number;
  dropGapUiIdx: number;
  pointerId: number;
}

export function LayersPanel() {
  const isOpen = useLayerHistoryStore((s) => s.isLayersPanelOpen);
  const setLayersPanelOpen = useLayerHistoryStore((s) => s.setLayersPanelOpen);
  const toggleLayersPanel = useLayerHistoryStore((s) => s.toggleLayersPanel);
  const setHoveredLayerItem = useLayerHistoryStore((s) => s.setHoveredLayerItem);
  const reorderItems = useLayerHistoryStore((s) => s.reorderItems);
  const undo = useLayerHistoryStore((s) => s.undo);
  const redo = useLayerHistoryStore((s) => s.redo);
  const canUndo = useLayerHistoryStore((s) => s.past.length > 0);
  const canRedo = useLayerHistoryStore((s) => s.future.length > 0);

  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const isSizePanelOpen = useBoardStore((s) => s.isSizePanelOpen);

  const notes = useNotesStore((s) => s.notes);
  const selectedNoteId = useNotesStore((s) => s.selectedNoteId);
  const photos = usePhotosStore((s) => s.photos);
  const selectedPhotoId = usePhotosStore((s) => s.selectedPhotoId);
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const docFiles = useDocumentsStore((s) => s.files);
  const selectedDocumentId = useDocumentsStore((s) => s.selectedDocumentId);
  const textBoxes = useTextBoxesStore((s) => s.textBoxes);
  const selectedTextBoxId = useTextBoxesStore((s) => s.selectedTextBoxId);
  const shapes = useShapesStore((s) => s.shapes);
  const customShapes = useShapesStore((s) => s.customShapes);
  const selectedShapeId = useShapesStore((s) => s.selectedShapeId);
  const arrows = useArrowsStore((s) => s.arrows);
  const selectedArrowId = useArrowsStore((s) => s.selectedArrowId);
  const strokes = useDrawingsStore((s) => s.strokes);
  const selectedStrokeId = useDrawingsStore((s) => s.selectedStrokeId);

  const rows = useMemo(
    () =>
      buildLayersPanelRows({
        notes,
        photos,
        docs: pinnedDocs,
        docFiles,
        textBoxes,
        shapes,
        customShapes,
        arrows,
        annotations: strokes,
      }),
    [notes, photos, pinnedDocs, docFiles, textBoxes, shapes, customShapes, arrows, strokes]
  );

  const selectedKey = useMemo(() => {
    if (selectedDocumentId) return makeLayerKey('document', selectedDocumentId);
    if (selectedPhotoId) return makeLayerKey('photo', selectedPhotoId);
    if (selectedNoteId) return makeLayerKey('note', selectedNoteId);
    if (selectedShapeId) return makeLayerKey('shape', selectedShapeId);
    if (selectedArrowId) return makeLayerKey('arrow', selectedArrowId);
    if (selectedStrokeId) return makeLayerKey('annotation', selectedStrokeId);
    if (selectedTextBoxId) return makeLayerKey('textbox', selectedTextBoxId);
    return null;
  }, [
    selectedDocumentId,
    selectedPhotoId,
    selectedNoteId,
    selectedShapeId,
    selectedArrowId,
    selectedStrokeId,
    selectedTextBoxId,
  ]);

  const selectedRow = useMemo(
    () => (selectedKey ? rows.find((r) => makeLayerKey(r.kind, r.id) === selectedKey) ?? null : null),
    [rows, selectedKey]
  );

  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [listViewportH, setListViewportH] = useState(320);
  const [dragState, setDragState] = useState<DragState | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const toggleBtnRef = useRef<HTMLButtonElement>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragCleanupRef = useRef<(() => void) | null>(null);

  // Measure scroll viewport for clean >150-row list windowing
  useEffect(() => {
    const el = listRef.current;
    if (!el || !isOpen) return;

    const updateSize = () => {
      setListViewportH(el.clientHeight || 320);
    };
    updateSize();

    if (typeof ResizeObserver === 'function') {
      const obs = new ResizeObserver(updateSize);
      obs.observe(el);
      return () => obs.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [isOpen]);

  // Cleanup active drag listeners on unmount or panel close
  useEffect(() => {
    if (!isOpen) {
      dragCleanupRef.current?.();
      setDragState(null);
      setHoveredLayerItem(null);
    }
  }, [isOpen, setHoveredLayerItem]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  // Keep focus aligned when a row moves via keyboard Alt+Up/Down
  useEffect(() => {
    if (!focusedKey || !isOpen) return;
    const node = rowRefs.current.get(focusedKey);
    if (node && document.activeElement !== node) {
      // Only refocus if focus was already inside the panel list
      if (listRef.current?.contains(document.activeElement)) {
        node.focus();
      }
    }
  }, [rows, focusedKey, isOpen]);

  const listWindow = useMemo(
    () => computeLayerListWindow(rows.length, scrollTop, listViewportH),
    [rows.length, scrollTop, listViewportH]
  );

  const visibleRows = useMemo(
    () => rows.slice(listWindow.startIndex, listWindow.endIndex),
    [rows, listWindow.startIndex, listWindow.endIndex]
  );

  const announce = useCallback((msg: string) => {
    setLiveAnnouncement(msg);
  }, []);

  const moveRowByStep = useCallback(
    (row: LayersPanelRow, direction: 'front' | 'forward' | 'backward' | 'back') => {
      const ok = reorderItems([{ kind: row.kind, id: row.id }], direction);
      if (!ok) return;
      const total = rows.length;
      const nextPos =
        direction === 'front'
          ? 1
          : direction === 'back'
            ? total
            : direction === 'forward'
              ? Math.max(1, row.uiIndex)
              : Math.min(total, row.uiIndex + 2);
      announce(`Moved ${row.label} to position ${nextPos} of ${total}`);
    },
    [reorderItems, rows.length, announce]
  );

  const startRowPointerDrag = useCallback(
    (e: React.PointerEvent<HTMLElement>, row: LayersPanelRow) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (rows.length <= 1) return;

      const listEl = listRef.current;
      if (!listEl) return;

      dragCleanupRef.current?.();

      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      let draggingStarted = false;
      let currentDropGap = row.uiIndex;

      const computeGapFromClientY = (clientY: number): number => {
        const rect = listEl.getBoundingClientRect();
        const offsetY = clientY - rect.top + listEl.scrollTop;
        const rawGap = Math.round(offsetY / LAYER_PANEL_ROW_HEIGHT);
        return Math.max(0, Math.min(rows.length, rawGap));
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (!draggingStarted) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) {
            return;
          }
          draggingStarted = true;
          selectLayerRowItem(row.kind, row.id);
        }

        const nextGap = computeGapFromClientY(ev.clientY);
        currentDropGap = nextGap;
        setDragState({
          kind: row.kind,
          id: row.id,
          label: row.label,
          fromUiIdx: row.uiIndex,
          dropGapUiIdx: nextGap,
          pointerId,
        });
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onEscape);
        dragCleanupRef.current = null;
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        setDragState(null);
        if (!draggingStarted) return;

        const moveOp = computePanelDropMoveOp(
          rows.length,
          row.uiIndex,
          currentDropGap
        );
        if (moveOp) {
          const ok = useLayerHistoryStore
            .getState()
            .reorderItems([{ kind: row.kind, id: row.id }], {
              type: 'moveToIndex',
              targetIndex: moveOp.targetIndex,
            });
          if (ok) {
            announce(
              `Moved ${row.label} to position ${moveOp.destUiIdx + 1} of ${rows.length}`
            );
          }
        }
      };

      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        setDragState(null);
      };

      const onEscape = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          ev.stopPropagation();
          cleanup();
          setDragState(null);
        }
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onEscape);
    },
    [rows.length, announce]
  );

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>, row: LayersPanelRow) => {
      const idx = row.uiIndex;
      if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (idx > 0) {
          setFocusedKey(makeLayerKey(row.kind, row.id));
          moveRowByStep(row, 'forward');
        }
        return;
      }
      if (e.altKey && e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (idx < rows.length - 1) {
          setFocusedKey(makeLayerKey(row.kind, row.id));
          moveRowByStep(row, 'backward');
        }
        return;
      }
      if (e.altKey && e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        if (idx > 0) {
          setFocusedKey(makeLayerKey(row.kind, row.id));
          moveRowByStep(row, 'front');
        }
        return;
      }
      if (e.altKey && e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        if (idx < rows.length - 1) {
          setFocusedKey(makeLayerKey(row.kind, row.id));
          moveRowByStep(row, 'back');
        }
        return;
      }

      if (e.key === 'ArrowUp' && !e.altKey) {
        e.preventDefault();
        const prev = rows[Math.max(0, idx - 1)];
        if (prev) {
          const k = makeLayerKey(prev.kind, prev.id);
          setFocusedKey(k);
          rowRefs.current.get(k)?.focus();
        }
      } else if (e.key === 'ArrowDown' && !e.altKey) {
        e.preventDefault();
        const next = rows[Math.min(rows.length - 1, idx + 1)];
        if (next) {
          const k = makeLayerKey(next.kind, next.id);
          setFocusedKey(k);
          rowRefs.current.get(k)?.focus();
        }
      } else if (e.key === 'Home' && !e.altKey) {
        e.preventDefault();
        const first = rows[0];
        if (first) {
          const k = makeLayerKey(first.kind, first.id);
          setFocusedKey(k);
          rowRefs.current.get(k)?.focus();
        }
      } else if (e.key === 'End' && !e.altKey) {
        e.preventDefault();
        const last = rows[rows.length - 1];
        if (last) {
          const k = makeLayerKey(last.kind, last.id);
          setFocusedKey(k);
          rowRefs.current.get(k)?.focus();
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectLayerRowItem(row.kind, row.id);
        announce(`Selected ${row.label}`);
      }
    },
    [rows, moveRowByStep, announce]
  );

  if (isViewerOpen) {
    return null;
  }

  const activeSelectionRef: LayerItemRef | null = selectedRow
    ? { kind: selectedRow.kind, id: selectedRow.id }
    : null;
  const canRaiseSelected = Boolean(
    selectedRow && rows.length > 1 && selectedRow.uiIndex > 0
  );
  const canLowerSelected = Boolean(
    selectedRow && rows.length > 1 && selectedRow.uiIndex < rows.length - 1
  );

  const tabIndex = isOpen ? 0 : -1;

  return (
    <>
      {/* Top-right pinned aged-paper Layers toggle tab (hidden when Layers or Size panel is open) */}
      {!isOpen && !isSizePanelOpen && (
        <div className="pointer-events-none fixed right-3 top-3 sm:right-4 sm:top-4 z-20">
          <div className="relative inline-block rotate-1">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 -top-2 z-10 -translate-x-1/2"
            >
              <div className="h-3.5 w-3.5 rounded-full border border-[var(--hud-red-border)] bg-[radial-gradient(circle_at_35%_30%,#C95448_0%,#8E2F25_58%,#521610_100%)] shadow-[0_3px_4px_rgba(0,0,0,0.65)]" />
            </div>

            <button
              ref={toggleBtnRef}
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                toggleLayersPanel();
              }}
              title="Open Layers panel (L)"
              aria-label="Open Layers panel (L)"
              aria-expanded={isOpen}
              className="hud-paper-sheet hud-paper-curl pointer-events-auto relative flex items-center gap-2 rounded-[3px] px-4 pt-3.5 pb-2.5 text-left transition-transform duration-150 hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-2"
            >
              <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
              <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />
              <Layers className="h-4 w-4 text-[var(--hud-ink)]" />
              <span className="font-hud-heading text-xs leading-none tracking-[0.1em] text-[var(--hud-ink)]">
                Layers
              </span>
              <span className="rounded-[2px] border border-[var(--hud-paper-stitch)]/70 bg-[var(--hud-key-bg)] px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[var(--hud-ink)]">
                {rows.length}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Docked right-hand desktop panel / responsive mobile sheet */}
      <aside
        aria-label="Board layers panel"
        aria-hidden={!isOpen}
        className={[
          'hud-panel-slide fixed z-30 left-3 right-3 top-[92px] md:left-auto md:right-4 md:top-4 md:w-[min(20.5rem,calc(100vw-2rem))]',
          isOpen
            ? 'pointer-events-auto translate-x-0 opacity-100'
            : 'pointer-events-none translate-x-[calc(100%+2rem)] opacity-0',
        ].join(' ')}
      >
        <div className="hud-leather-deck relative rounded-[4px] p-2 pt-4">
          {/* Brass clipboard clamp */}
          <div
            aria-hidden="true"
            className="hud-brass-label absolute left-1/2 -top-2 z-20 flex h-5 w-24 -translate-x-1/2 items-center justify-between rounded-[2px] px-2"
          >
            <span className="hud-brass-rivet" />
            <span className="font-hud-heading text-xs leading-none tracking-[0.12em] text-[var(--hud-ink)]">
              LAYERS
            </span>
            <span className="hud-brass-rivet" />
          </div>

          {/* Inner aged manila paper sheet */}
          <div className="hud-paper-sheet hud-paper-curl flex max-h-[calc(100vh-236px)] md:max-h-[calc(100vh-116px)] flex-col rounded-[2px] p-3.5">
            {/* Header */}
            <div className="flex items-start justify-between gap-2 border-b border-[var(--hud-paper-border)]/60 pb-2.5">
              <div>
                <h2 className="font-hud-heading text-base leading-tight text-[var(--hud-ink)]">
                  Layer Stack
                </h2>
                <p className="mt-0.5 font-hud-data text-xs font-bold text-[var(--hud-ink-soft)]">
                  {rows.length} {rows.length === 1 ? 'item' : 'items'} · Front at top
                </p>
              </div>
              <button
                type="button"
                tabIndex={tabIndex}
                onClick={() => setLayersPanelOpen(false)}
                title="Close Layers panel (Esc)"
                aria-label="Close Layers panel"
                className="hud-key flex h-7 w-7 items-center justify-center rounded-[2px]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable, windowed layer list */}
            <div
              ref={listRef}
              role="listbox"
              aria-label="Board layers, ordered front to back"
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              className="relative mt-2.5 min-h-[120px] flex-1 overflow-y-auto pr-0.5"
            >
              {rows.length === 0 ? (
                <div className="flex h-full min-h-[112px] flex-col items-center justify-center rounded-[3px] border border-dashed border-[var(--hud-paper-border)]/60 px-3 py-4 text-center">
                  <p className="font-hud-data text-sm font-bold text-[var(--hud-ink)]">
                    No items on board
                  </p>
                  <p className="mt-1 font-hud-data text-xs text-[var(--hud-ink-soft)]">
                    Add a note, photo, PDF, or double-click the board to write text.
                  </p>
                </div>
              ) : (
                <div
                  style={{ height: `${listWindow.totalHeightPx}px` }}
                  className="relative w-full"
                >
                  {/* Live drop insertion line */}
                  {dragState && (
                    <div
                      aria-hidden="true"
                      style={{
                        top: `${Math.max(0, Math.min(listWindow.totalHeightPx - 2, dragState.dropGapUiIdx * LAYER_PANEL_ROW_HEIGHT - 1))}px`,
                      }}
                      className="pointer-events-none absolute left-0 right-0 z-20 flex items-center"
                    >
                      <span className="h-2 w-2 rounded-full bg-[var(--hud-red)]" />
                      <span className="h-[2px] flex-1 bg-[var(--hud-red)]" />
                      <span className="h-2 w-2 rounded-full bg-[var(--hud-red)]" />
                    </div>
                  )}

                  <div
                    style={{
                      transform: `translateY(${listWindow.offsetTopPx}px)`,
                    }}
                    className="flex flex-col"
                  >
                    {visibleRows.map((row) => {
                      const key = makeLayerKey(row.kind, row.id);
                      const isRowSelected = key === selectedKey;
                      const isDraggingThis =
                        dragState?.kind === row.kind && dragState.id === row.id;
                      const isFocusable =
                        tabIndex === 0 &&
                        (focusedKey
                          ? focusedKey === key
                          : selectedKey
                            ? isRowSelected
                            : row.uiIndex === 0);

                      return (
                        <div
                          key={key}
                          style={{ height: `${LAYER_PANEL_ROW_HEIGHT}px` }}
                          className="pb-1"
                        >
                          <div
                            ref={(node) => {
                              if (node) rowRefs.current.set(key, node);
                              else rowRefs.current.delete(key);
                            }}
                            role="option"
                            aria-selected={isRowSelected}
                            aria-label={`${row.label}, ${row.subtitle}, layer ${row.uiIndex + 1} of ${rows.length}`}
                            tabIndex={isFocusable ? 0 : -1}
                            onFocus={() => setFocusedKey(key)}
                            onMouseEnter={() =>
                              setHoveredLayerItem({ kind: row.kind, id: row.id })
                            }
                            onMouseLeave={() => {
                              const cur = useLayerHistoryStore.getState().hoveredLayerItem;
                              if (cur && cur.kind === row.kind && cur.id === row.id) {
                                setHoveredLayerItem(null);
                              }
                            }}
                            onPointerDown={(e) => startRowPointerDrag(e, row)}
                            onClick={() => {
                              setFocusedKey(key);
                              selectLayerRowItem(row.kind, row.id);
                            }}
                            onKeyDown={(e) => handleRowKeyDown(e, row)}
                            className={[
                              'group flex h-full cursor-pointer select-none items-center gap-1.5 rounded-[3px] border px-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--hud-focus-ring)] focus-visible:outline-offset-[-1px]',
                              isRowSelected
                                ? 'border-[var(--hud-ink)] bg-[var(--hud-active-bg)] text-[var(--hud-active-fg)]'
                                : 'border-[var(--hud-paper-border)]/55 bg-[var(--hud-key-bg)]/85 text-[var(--hud-ink)] hover:bg-[var(--hud-key-hover)]',
                              isDraggingThis ? 'opacity-50' : '',
                            ].join(' ')}
                          >
                          <span
                            aria-hidden="true"
                            className="flex shrink-0 cursor-grab items-center opacity-60 group-hover:opacity-100"
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </span>

                          <span
                            aria-hidden="true"
                            className="flex shrink-0 items-center gap-1"
                          >
                            {renderKindIcon(row.kind)}
                            {row.accentColor && (
                              <span
                                style={{ backgroundColor: row.accentColor }}
                                className="h-2 w-2 rounded-full border border-[var(--hud-ink)]/50"
                              />
                            )}
                          </span>

                          <div className="min-w-0 flex-1 leading-tight">
                            <div className="truncate font-hud-data text-[13px] font-bold">
                              {row.label}
                            </div>
                            <div
                              className={[
                                'truncate font-hud-data text-[11px] font-semibold',
                                isRowSelected ? 'text-[var(--hud-active-fg)]' : 'text-[var(--hud-ink-soft)]',
                              ].join(' ')}
                            >
                              {row.subtitle}
                            </div>
                          </div>

                          <div
                            className="flex shrink-0 items-center gap-0.5"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              tabIndex={tabIndex}
                              disabled={row.uiIndex === 0}
                              onClick={() => moveRowByStep(row, 'forward')}
                              title={`Move ${row.label} forward (Alt+Up)`}
                              aria-label={`Move ${row.label} forward`}
                              className={[
                                'flex h-6 w-6 items-center justify-center rounded-[2px] border disabled:opacity-35',
                                isRowSelected
                                  ? 'border-[var(--hud-paper-border)]/45 bg-[var(--hud-active-bg)] text-[var(--hud-active-fg)] hover:bg-[var(--hud-active-bg)]'
                                  : 'border-[var(--hud-ink)]/55 bg-[var(--hud-key-hover)] text-[var(--hud-ink)] hover:bg-[var(--hud-input-bg)]',
                              ].join(' ')}
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              tabIndex={tabIndex}
                              disabled={row.uiIndex >= rows.length - 1}
                              onClick={() => moveRowByStep(row, 'backward')}
                              title={`Move ${row.label} backward (Alt+Down)`}
                              aria-label={`Move ${row.label} backward`}
                              className={[
                                'flex h-6 w-6 items-center justify-center rounded-[2px] border disabled:opacity-35',
                                isRowSelected
                                  ? 'border-[var(--hud-paper-border)]/45 bg-[var(--hud-active-bg)] text-[var(--hud-active-fg)] hover:bg-[var(--hud-active-bg)]'
                                  : 'border-[var(--hud-ink)]/55 bg-[var(--hud-key-hover)] text-[var(--hud-ink)] hover:bg-[var(--hud-input-bg)]',
                              ].join(' ')}
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Sticky Footer Controls */}
            <div className="mt-2.5 flex flex-col gap-2 border-t border-[var(--hud-paper-border)]/60 pt-2.5">
              <div className="flex items-center justify-between gap-1">
                <div role="group" aria-label="Layer order actions" className="flex items-center gap-1">
                  <button
                    type="button"
                    tabIndex={tabIndex}
                    disabled={!canRaiseSelected}
                    onClick={() =>
                      activeSelectionRef &&
                      reorderItems([activeSelectionRef], 'front')
                    }
                    title="Bring to Front (Ctrl+Shift+])"
                    aria-label="Bring to Front (Ctrl+Shift+])"
                    className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
                  >
                    <ChevronsUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    tabIndex={tabIndex}
                    disabled={!canRaiseSelected}
                    onClick={() =>
                      activeSelectionRef &&
                      reorderItems([activeSelectionRef], 'forward')
                    }
                    title="Bring Forward (Ctrl+])"
                    aria-label="Bring Forward (Ctrl+])"
                    className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    tabIndex={tabIndex}
                    disabled={!canLowerSelected}
                    onClick={() =>
                      activeSelectionRef &&
                      reorderItems([activeSelectionRef], 'backward')
                    }
                    title="Send Backward (Ctrl+[)"
                    aria-label="Send Backward (Ctrl+[)"
                    className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    tabIndex={tabIndex}
                    disabled={!canLowerSelected}
                    onClick={() =>
                      activeSelectionRef &&
                      reorderItems([activeSelectionRef], 'back')
                    }
                    title="Send to Back (Ctrl+Shift+[)"
                    aria-label="Send to Back (Ctrl+Shift+[)"
                    className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
                  >
                    <ChevronsDown className="h-4 w-4" />
                  </button>
                </div>

                <div role="group" aria-label="Layer history actions" className="flex items-center gap-1">
                  <button
                    type="button"
                    tabIndex={tabIndex}
                    disabled={!canUndo}
                    onClick={() => undo()}
                    title="Undo Layer Order (Ctrl+Alt+Z)"
                    aria-label="Undo Layer Order (Ctrl+Alt+Z)"
                    className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    tabIndex={tabIndex}
                    disabled={!canRedo}
                    onClick={() => redo()}
                    title="Redo Layer Order (Ctrl+Alt+Y)"
                    aria-label="Redo Layer Order (Ctrl+Alt+Y)"
                    className="hud-key flex h-8 w-8 items-center justify-center rounded-[2px]"
                  >
                    <Redo2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <p className="font-hud-data text-[11px] font-semibold text-[var(--hud-ink-soft)]">
                Drag rows or press Alt+Up/Down to reorder · Press L to toggle
              </p>
            </div>

            <div className="sr-only" aria-live="polite" aria-atomic="true">
              {liveAnnouncement}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
