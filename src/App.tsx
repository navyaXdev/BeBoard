import { useEffect } from 'react';
import { InvestigationBoard } from './components/board/InvestigationBoard';
import { Toolbar } from './components/ui/Toolbar';
import { SizePanel } from './components/ui/SizePanel';
import { LayersPanel } from './components/ui/LayersPanel';
import { ShapeInspector } from './components/ui/ShapeInspector';
import { ArrowInspector } from './components/ui/ArrowInspector';
import { DrawingPanel } from './components/ui/DrawingPanel';
import { DrawingMaterialsDialog } from './components/ui/DrawingMaterialsDialog';
import {
  BoardTextBoxEditorOverlay,
  TextBoxStatusToast,
} from './components/ui/BoardTextBoxEditorOverlay';
import { MultiSelectionBadge } from './components/ui/MultiSelectionBadge';
import { DeleteToast } from './components/ui/DeleteToast';
import { NoteEditorOverlay } from './components/ui/NoteEditorOverlay';
import {
  PhotoCaptionOverlay,
  PhotoDeleteDialog,
  PhotoStatusToast,
} from './components/ui/PhotoOverlays';
import {
  RopeSelectionControls,
  RopeStatusToast,
  SelectedItemRopeBadge,
} from './components/ui/RopeOverlays';
import { DocumentsDialog } from './components/ui/DocumentsDialog';
import { PagePickerDialog } from './components/ui/PagePickerDialog';
import {
  DocumentDeleteDialog,
  DocumentStatusToast,
} from './components/ui/DocumentOverlays';
import { DocumentViewer } from './components/ui/DocumentViewer';
import { NoteViewer } from './components/ui/NoteViewer';
import { PhotoViewer } from './components/ui/PhotoViewer';
import { ActiveCaseBar } from './components/cases/ActiveCaseBar';
import { CaseHomePage } from './components/cases/CaseHomePage';
import { DesktopAppHost } from '../app/renderer/DesktopAppHost';
import { DesktopErrorBoundary } from '../app/renderer/DesktopErrorBoundary';
import { isDesktopApp } from './utils/desktopProjectBridge';
import { useBoardStore } from './store/useBoardStore';
import { useCameraStore } from './store/useCameraStore';
import { useCasesStore } from './store/useCasesStore';
import { useDocumentFlipStore } from './store/useDocumentFlipStore';
import { useDocumentsStore } from './store/useDocumentsStore';
import {
  emitCompactRenormalization,
  useLayerHistoryStore,
} from './store/useLayerHistoryStore';
import { useNotesStore } from './store/useNotesStore';
import { usePhotosStore } from './store/usePhotosStore';
import {
  ensureRopesCascadeSubscription,
  useRopesStore,
} from './store/useRopesStore';
import { useShapesStore } from './store/useShapesStore';
import { useArrowsStore } from './store/useArrowsStore';
import { useDrawingsStore } from './store/useDrawingsStore';
import { useDrawingMaterialsStore } from './store/useDrawingMaterialsStore';
import { useGlobalHistoryStore } from './store/useGlobalHistoryStore';
import { useMultiSelectionStore } from './store/useMultiSelectionStore';
import { useTextBoxesStore } from './store/useTextBoxesStore';
import {
  bulkReorderSelectedLayers,
  deleteBoardSelection,
  groupSelectedObjects,
  pruneGroupsAgainstLiveStores,
  ungroupSelectedObjects,
} from './utils/groupOperations';
import { ensureDefaultConnectorAdaptersRegistered } from './utils/connectorAdapters';
import { useViewerStore } from './store/useViewerStore';
import { getNoteDimensions } from './types/note';
import { getPhotoDimensions } from './types/photo';
import { getArrowBoundingBox } from './utils/arrowPath';
import { getStrokeBoundingBox } from './utils/strokeGeometry';
import { getDocumentStackDimensions } from './utils/documentBounds';
import { isPdfFilenameOrMime, preparePdfImport } from './utils/pdfLoader';
import type { CameraPresetId } from './types/camera';
import {
  shouldTriggerLayerShortcut,
  shouldTriggerNoteZoomShortcut,
  shouldTriggerViewShortcut,
} from './utils/shortcutGuard';
import { projectItemScreenRect } from './utils/viewerMath';
import { handlePhotoFileBatch } from './utils/uploadPhotos';
import { runInitialLayerMigration } from './utils/layerOrder';
import { handleGlobalEscape } from './utils/selectionConsistency';
import {
  computeRenormalizedZMap,
  shouldRenormalizeZ,
  syncZOrderWatermark,
} from './utils/zOrder';

const PRESET_SHORTCUTS: Record<string, CameraPresetId> = {
  '1': 'front',
  '2': 'angled',
  '3': 'topDown',
  '4': 'left',
  '5': 'right',
  '6': 'closeUp',
};

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return Boolean(
    el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable ||
      el.closest?.('[contenteditable="true"]')
  );
}

export function App() {
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);
  const toggleGrid = useBoardStore((s) => s.toggleGrid);
  const selectPreset = useCameraStore((s) => s.selectPreset);
  const createNoteAt = useNotesStore((s) => s.createNoteAt);
  const deleteNote = useNotesStore((s) => s.deleteNote);
  const activeViewer = useViewerStore((s) => s.activeViewer);
  const screen = useCasesStore((s) => s.screen);

  // Close global document/picker dialogs whenever a full-screen viewer opens so DOC stays inactive
  useEffect(() => {
    if (!activeViewer) return;
    const docsState = useDocumentsStore.getState();
    if (docsState.isDocumentsDialogOpen) docsState.closeDocumentsDialog();
    if (docsState.pickerSession) docsState.openPickerSession(null);
  }, [activeViewer]);

  // Startup one-time layer migration, z-order renormalization, orphan cleanup, and 3-store dangling rope cleanup
  useEffect(() => {
    const unsubscribeCascade = ensureRopesCascadeSubscription();
    const notesState = useNotesStore.getState();
    const photosState = usePhotosStore.getState();
    const docsState = useDocumentsStore.getState();
    const tbState = useTextBoxesStore.getState();
    const shapesState = useShapesStore.getState();
    const arrowsState = useArrowsStore.getState();
    const drawingsState = useDrawingsStore.getState();

    const allStoresParsedOk =
      notesState.metadataParsedOk &&
      photosState.metadataParsedOk &&
      docsState.metadataParsedOk &&
      tbState.metadataParsedOk &&
      shapesState.metadataParsedOk &&
      arrowsState.metadataParsedOk &&
      drawingsState.metadataParsedOk;

    if (allStoresParsedOk) {
      runInitialLayerMigration({
        notes: notesState.notes,
        photos: photosState.photos,
        docs: docsState.pinnedDocs,
        textBoxes: tbState.textBoxes,
        shapes: shapesState.shapes,
        arrows: arrowsState.arrows,
        annotations: drawingsState.strokes,
        allParsedOk: true,
        applyNoteZ: (map) => useNotesStore.getState().renormalizeZIndices(map),
        applyPhotoZ: (map) => usePhotosStore.getState().renormalizeZIndices(map),
        applyDocZ: (map) => useDocumentsStore.getState().renormalizeZIndices(map),
        applyTextBoxZ: (map) => useTextBoxesStore.getState().renormalizeZIndices(map),
        applyShapeZ: (map) => useShapesStore.getState().renormalizeZIndices(map),
        applyArrowZ: (map) => useArrowsStore.getState().renormalizeZIndices(map),
        applyAnnotationZ: (map) => useDrawingsStore.getState().renormalizeZIndices(map),
      });
    }

    const latestNotes = useNotesStore.getState().notes;
    const latestPhotos = usePhotosStore.getState().photos;
    const latestDocs = useDocumentsStore.getState().pinnedDocs;
    const latestTextBoxes = useTextBoxesStore.getState().textBoxes;
    const latestShapes = useShapesStore.getState().shapes;
    const latestArrows = useArrowsStore.getState().arrows;
    const latestDrawings = useDrawingsStore.getState().strokes;

    syncZOrderWatermark([
      ...latestNotes,
      ...latestPhotos,
      ...latestDocs,
      ...latestTextBoxes,
      ...latestShapes,
      ...latestArrows,
      ...latestDrawings,
    ]);

    if (
      allStoresParsedOk &&
      shouldRenormalizeZ([
        ...latestNotes,
        ...latestPhotos,
        ...latestDocs,
        ...latestTextBoxes,
        ...latestShapes,
        ...latestArrows,
        ...latestDrawings,
      ])
    ) {
      const map = computeRenormalizedZMap(
        latestNotes,
        latestPhotos,
        latestDocs,
        latestTextBoxes,
        latestDrawings,
        latestShapes,
        latestArrows
      );
      useNotesStore.getState().renormalizeZIndices(map);
      usePhotosStore.getState().renormalizeZIndices(map);
      useDocumentsStore.getState().renormalizeZIndices(map);
      useTextBoxesStore.getState().renormalizeZIndices(map);
      useShapesStore.getState().renormalizeZIndices(map);
      useArrowsStore.getState().renormalizeZIndices(map);
      useDrawingsStore.getState().renormalizeZIndices(map);
      emitCompactRenormalization(map);
    }
    ensureDefaultConnectorAdaptersRegistered();
    if (allStoresParsedOk) {
      useArrowsStore.getState().reconcileMissingConnections();
      pruneGroupsAgainstLiveStores(true);
    }
    void photosState.runStartupOrphanCleanup();
    void docsState.runStartupOrphanCleanup();
    useRopesStore
      .getState()
      .runStartupDanglingCleanup(
        notesState.metadataParsedOk,
        photosState.metadataParsedOk,
        docsState.metadataParsedOk
      );
    return () => {
      unsubscribeCascade();
    };
  }, []);

  // Window-level PDF & image drag-and-drop + clipboard image paste
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (useCasesStore.getState().screen !== 'board') return;
      e.preventDefault();
    };

    const onDrop = (e: DragEvent) => {
      if (useCasesStore.getState().screen !== 'board') return;
      e.preventDefault();
      if (useViewerStore.getState().activeViewer !== null) return;
      if (!e.dataTransfer?.files?.length) return;
      const dropped = Array.from(e.dataTransfer.files);
      const pdfFile = dropped.find((f) => isPdfFilenameOrMime(f));
      if (pdfFile) {
        void (async () => {
          const docsState = useDocumentsStore.getState();
          try {
            const prepared = await preparePdfImport(pdfFile, pdfFile.name);
            docsState.closeDocumentsDialog();
            docsState.openPickerSession({
              mode: 'import',
              documentId: prepared.documentId,
              file: prepared.file,
              title: prepared.title,
              pageCount: prepared.pageCount,
              firstPageAspectHW: prepared.firstPageAspectHW,
              thumbBlob: prepared.thumbBlob,
            });
          } catch (err) {
            docsState.setStatusMessage(
              err instanceof Error ? err.message : 'Could not open PDF file.'
            );
          }
        })();
        return;
      }

      const imageFiles = dropped.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length > 0) {
        void handlePhotoFileBatch(imageFiles);
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      if (useCasesStore.getState().screen !== 'board') return;
      const notesState = useNotesStore.getState();
      const photosState = usePhotosStore.getState();
      if (
        useViewerStore.getState().activeViewer !== null ||
        notesState.editingNoteId !== null ||
        photosState.editingCaptionPhotoId !== null ||
        useTextBoxesStore.getState().editingTextBoxId !== null ||
        isEditableTarget(e.target)
      ) {
        return;
      }

      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedImages: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) pastedImages.push(f);
        }
      }
      if (pastedImages.length > 0) {
        e.preventDefault();
        void handlePhotoFileBatch(pastedImages);
      }
    };

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, []);

  // Global keyboard shortcuts (strictly guarded while typing, editing, confirming, or dragging)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useCasesStore.getState().screen !== 'board') return;
      const isTypingInInput = isEditableTarget(e.target);
      const notesState = useNotesStore.getState();
      const photosState = usePhotosStore.getState();

      const ropesState = useRopesStore.getState();
      const docsState = useDocumentsStore.getState();
      const shapesState = useShapesStore.getState();
      const arrowsState = useArrowsStore.getState();
      const drawingsState = useDrawingsStore.getState();
      const multiState = useMultiSelectionStore.getState();
      const tbState = useTextBoxesStore.getState();
      const viewerState = useViewerStore.getState();
      const isDocumentDialogOpen =
        docsState.isDocumentsDialogOpen ||
        docsState.pickerSession !== null ||
        docsState.confirmDeleteStackId !== null ||
        docsState.confirmDeleteFileId !== null;

      // Full-screen viewer owns all keyboard navigation and Escape while open
      if (viewerState.activeViewer !== null) {
        return;
      }

      if (
        notesState.editingNoteId !== null ||
        photosState.editingCaptionPhotoId !== null ||
        tbState.editingTextBoxId !== null ||
        photosState.confirmDeletePhotoId !== null ||
        ropesState.editingLabelRopeId !== null ||
        multiState.isConfirmBulkDeleteOpen ||
        useDrawingMaterialsStore.getState().isDialogOpen ||
        isDocumentDialogOpen ||
        isTypingInInput
      ) {
        return;
      }

      if (e.key === 'Escape') {
        const result = handleGlobalEscape({
          isTypingInInput,
          onCancelActiveDrawing: () => {
            window.dispatchEvent(new CustomEvent('beboard:cancel-active-drawing'));
          },
        });
        if (result !== 'none') {
          e.preventDefault();
          if (result === 'handled-stop-immediate') {
            e.stopPropagation();
            e.stopImmediatePropagation();
          }
          return;
        }
      }

      const isDragging =
        useBoardStore.getState().draggingHandle !== null ||
        notesState.draggingNoteId !== null ||
        photosState.draggingPhotoId !== null ||
        photosState.resizingPhotoId !== null ||
        docsState.draggingDocumentId !== null ||
        docsState.resizingDocumentId !== null ||
        shapesState.draggingShapeId !== null ||
        shapesState.transformingShapeId !== null ||
        arrowsState.draggingArrowId !== null ||
        arrowsState.editingNodeRef !== null ||
        drawingsState.draggingStrokeId !== null ||
        drawingsState.isDrawingActive ||
        tbState.draggingTextBoxId !== null ||
        multiState.isGroupDragging ||
        ropesState.isRopeDragging;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;

      // Dedicated text-box undo/redo shortcuts (Alt+Z / Alt+Shift+Z / Alt+Y),
      // keeping global Ctrl+Z / Ctrl+Y strictly for board-size history.
      if (e.altKey && !mod && !isDragging && key.toLowerCase() === 'z') {
        const handled = e.shiftKey ? tbState.redo() : tbState.undo();
        if (handled) {
          e.preventDefault();
          return;
        }
      } else if (e.altKey && !mod && !isDragging && key.toLowerCase() === 'y') {
        if (tbState.redo()) {
          e.preventDefault();
          return;
        }
      }

      // Arrow keys move selected photo, document stack, unlocked shape, or unlocked arrow
      if (
        !mod &&
        !e.altKey &&
        !isDragging &&
        (photosState.selectedPhotoId ||
          docsState.selectedDocumentId ||
          shapesState.selectedShapeId ||
          arrowsState.selectedArrowId) &&
        (key === 'ArrowUp' ||
          key === 'ArrowDown' ||
          key === 'ArrowLeft' ||
          key === 'ArrowRight')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? 0.5 : 0.1;
        const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
        const dy = key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0;
        if (docsState.selectedDocumentId) {
          docsState.nudgeSelectedDocument(dx, dy, useBoardStore.getState().bounds);
        } else if (photosState.selectedPhotoId) {
          photosState.nudgeSelectedPhoto(dx, dy, useBoardStore.getState().bounds);
        } else if (shapesState.selectedShapeId) {
          shapesState.nudgeSelectedShape(dx, dy, useBoardStore.getState().bounds);
        } else {
          arrowsState.nudgeSelectedArrow(dx, dy, useBoardStore.getState().bounds);
        }
        return;
      }

      // Dedicated cross-object layer history shortcuts (Ctrl/Cmd+Alt+Z / Shift+Z / Y)
      if (mod && e.altKey && (key.toLowerCase() === 'z' || key.toLowerCase() === 'y')) {
        if (
          shouldTriggerLayerShortcut({
            selectedItemId: null,
            hasOpenEditor: false,
            isTypingInInput,
            isDialogOpen: isDocumentDialogOpen,
            isViewerOpen: viewerState.activeViewer !== null,
            isViewsOpen: useCameraStore.getState().isViewsOpen,
            isDragging,
          })
        ) {
          const handled =
            key.toLowerCase() === 'y' || e.shiftKey
              ? useLayerHistoryStore.getState().redo()
              : useLayerHistoryStore.getState().undo();
          if (handled) {
            e.preventDefault();
            return;
          }
        }
      }

      // Cross-object layer reordering shortcuts: Ctrl/Cmd + [ / ] and Ctrl/Cmd + Shift + [ / ]
      const isBracketRight = e.code === 'BracketRight' || key === ']' || key === '}';
      const isBracketLeft = e.code === 'BracketLeft' || key === '[' || key === '{';
      if (mod && !e.altKey && (isBracketRight || isBracketLeft)) {
        const op = isBracketRight
          ? e.shiftKey
            ? 'front'
            : 'forward'
          : e.shiftKey
            ? 'back'
            : 'backward';
        if (multiState.items.length >= 2) {
          if (
            shouldTriggerLayerShortcut({
              selectedItemId: 'group',
              hasOpenEditor: false,
              isTypingInInput,
              isDialogOpen: isDocumentDialogOpen,
              isViewerOpen: viewerState.activeViewer !== null,
              isViewsOpen: useCameraStore.getState().isViewsOpen,
              isDragging,
            })
          ) {
            e.preventDefault();
            bulkReorderSelectedLayers(op);
            return;
          }
        }
        const selectedAnyId =
          docsState.selectedDocumentId ??
          photosState.selectedPhotoId ??
          notesState.selectedNoteId ??
          shapesState.selectedShapeId ??
          arrowsState.selectedArrowId ??
          drawingsState.selectedStrokeId ??
          tbState.selectedTextBoxId;
        if (
          selectedAnyId &&
          shouldTriggerLayerShortcut({
            selectedItemId: selectedAnyId,
            hasOpenEditor: false,
            isTypingInInput,
            isDialogOpen: isDocumentDialogOpen,
            isViewerOpen: viewerState.activeViewer !== null,
            isViewsOpen: useCameraStore.getState().isViewsOpen,
            isDragging,
          })
        ) {
          e.preventDefault();
          useLayerHistoryStore.getState().reorderSelected(op);
          return;
        }
      }

      if (mod && !e.altKey && key.toLowerCase() === 'g' && !isDragging) {
        if (e.shiftKey) {
          if (ungroupSelectedObjects()) {
            e.preventDefault();
            return;
          }
        } else if (multiState.items.length >= 2) {
          e.preventDefault();
          groupSelectedObjects();
          return;
        }
      }

      if (mod && !e.altKey && key.toLowerCase() === 'z') {
        const handled = e.shiftKey
          ? useGlobalHistoryStore.getState().redo()
          : useGlobalHistoryStore.getState().undo();
        if (handled) {
          e.preventDefault();
        }
      } else if (mod && !e.altKey && key.toLowerCase() === 'y') {
        if (useGlobalHistoryStore.getState().redo()) {
          e.preventDefault();
        }
      } else if (key.toLowerCase() === 'g' && !mod && !e.altKey) {
        toggleGrid();
      } else if (key.toLowerCase() === 'l' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        useLayerHistoryStore.getState().toggleLayersPanel();
      } else if (key.toLowerCase() === 's' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        arrowsState.cancelActiveTool();
        drawingsState.closeDrawPanel();
        useCameraStore.getState().setViewsOpen(false);
        shapesState.toggleShapesPopover();
      } else if (key.toLowerCase() === 'a' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        shapesState.setShapesPopoverOpen(false);
        drawingsState.closeDrawPanel();
        useCameraStore.getState().setViewsOpen(false);
        arrowsState.toggleArrowsPopover();
      } else if (key.toLowerCase() === 'w' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        shapesState.setShapesPopoverOpen(false);
        arrowsState.cancelActiveTool();
        useCameraStore.getState().setViewsOpen(false);
        drawingsState.toggleDrawPanel();
      } else if (key.toLowerCase() === 'n' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        ropesState.selectRope(null);
        photosState.selectPhoto(null);
        docsState.clearDocumentSelection();
        shapesState.setShapesPopoverOpen(false);
        shapesState.selectShape(null);
        arrowsState.cancelActiveTool();
        arrowsState.selectArrow(null);
        drawingsState.closeDrawPanel();
        drawingsState.clearStrokeSelection();
        tbState.selectTextBox(null);
        const getCenter = useCameraStore.getState().getBoardCenterPoint;
        const center = getCenter ? getCenter() : { x: 0, y: 0 };
        const currentBounds = useBoardStore.getState().bounds;
        createNoteAt(center?.x ?? 0, center?.y ?? 0, currentBounds);
      } else if (key.toLowerCase() === 'p' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        ropesState.selectRope(null);
        shapesState.setShapesPopoverOpen(false);
        arrowsState.cancelActiveTool();
        drawingsState.closeDrawPanel();
        window.dispatchEvent(new CustomEvent('beboard:open-photo-picker'));
      } else if (key.toLowerCase() === 'r' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        notesState.selectNote(null);
        photosState.selectPhoto(null);
        docsState.selectDocument(null);
        shapesState.setShapesPopoverOpen(false);
        shapesState.selectShape(null);
        arrowsState.cancelActiveTool();
        arrowsState.selectArrow(null);
        drawingsState.closeDrawPanel();
        drawingsState.clearStrokeSelection();
        ropesState.toggleRopeMode();
      } else if (key.toLowerCase() === 'd' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        ropesState.setRopeMode(false);
        shapesState.setShapesPopoverOpen(false);
        arrowsState.cancelActiveTool();
        drawingsState.closeDrawPanel();
        docsState.openDocumentsDialog();
      } else if (
        (key === ']' || key === 'PageDown' || key === '[' || key === 'PageUp') &&
        !mod &&
        !e.altKey &&
        !isDragging &&
        docsState.selectedDocumentId
      ) {
        const targetDoc = docsState.pinnedDocs.find(
          (d) => d.id === docsState.selectedDocumentId
        );
        if (targetDoc) {
          e.preventDefault();
          if (key === ']' || key === 'PageDown') {
            useDocumentFlipStore.getState().flipNext(targetDoc.id, targetDoc.pages.length);
          } else {
            useDocumentFlipStore.getState().flipPrev(targetDoc.id, targetDoc.pages.length);
          }
        }
      } else if (key.toLowerCase() === 'z' && !mod && !e.altKey) {
        const camState = useCameraStore.getState();
        const selectedTargetId =
          notesState.selectedNoteId ??
          photosState.selectedPhotoId ??
          docsState.selectedDocumentId ??
          shapesState.selectedShapeId ??
          arrowsState.selectedArrowId ??
          drawingsState.selectedStrokeId;
        if (
          shouldTriggerNoteZoomShortcut({
            editingNoteId: notesState.editingNoteId,
            selectedNoteId: selectedTargetId,
            isTypingInInput,
            isColorPopoverOpen: notesState.isColorPopoverOpen,
            isViewsOpen: camState.isViewsOpen,
            isDialogOpen: isDocumentDialogOpen,
            isViewerOpen: viewerState.activeViewer !== null,
            isDragging,
            hasModifier: mod || e.altKey,
          })
        ) {
          if (notesState.selectedNoteId) {
            const targetNote = notesState.notes.find(
              (n) => n.id === notesState.selectedNoteId
            );
            if (targetNote) {
              e.preventDefault();
              const dims = getNoteDimensions(targetNote.noteSize);
              camState.zoomToNote(
                targetNote.x,
                targetNote.y,
                dims.width,
                dims.height,
                targetNote.rotation
              );
            }
          } else if (photosState.selectedPhotoId) {
            const targetPhoto = photosState.photos.find(
              (p) => p.id === photosState.selectedPhotoId
            );
            if (targetPhoto) {
              e.preventDefault();
              const dims = getPhotoDimensions(targetPhoto.width, targetPhoto.aspect);
              camState.zoomToNote(
                targetPhoto.x,
                targetPhoto.y,
                dims.width,
                dims.height,
                targetPhoto.rotation
              );
            }
          } else if (docsState.selectedDocumentId) {
            const targetDoc = docsState.pinnedDocs.find(
              (d) => d.id === docsState.selectedDocumentId
            );
            if (targetDoc) {
              e.preventDefault();
              const dims = getDocumentStackDimensions(
                targetDoc.width,
                targetDoc.firstPageAspect
              );
              camState.zoomToNote(
                targetDoc.x,
                targetDoc.y,
                dims.width,
                dims.height,
                targetDoc.rotation,
                0.7
              );
            }
          } else if (shapesState.selectedShapeId) {
            const targetShape = shapesState.shapes.find(
              (sh) => sh.id === shapesState.selectedShapeId
            );
            if (targetShape) {
              e.preventDefault();
              camState.zoomToNote(
                targetShape.x,
                targetShape.y,
                targetShape.width,
                targetShape.height,
                targetShape.rotation
              );
            }
          } else if (arrowsState.selectedArrowId) {
            const targetArrow = arrowsState.arrows.find(
              (ar) => ar.id === arrowsState.selectedArrowId
            );
            if (targetArrow) {
              e.preventDefault();
              const bb = getArrowBoundingBox(targetArrow);
              camState.zoomToNote(
                bb.centerX,
                bb.centerY,
                Math.max(1.5, bb.maxX - bb.minX),
                Math.max(1.5, bb.maxY - bb.minY),
                0
              );
            }
          } else if (drawingsState.selectedStrokeId) {
            const targetStroke = drawingsState.strokes.find(
              (st) => st.id === drawingsState.selectedStrokeId
            );
            if (targetStroke) {
              e.preventDefault();
              const bb = getStrokeBoundingBox(targetStroke);
              camState.zoomToNote(
                bb.centerX,
                bb.centerY,
                Math.max(1.5, bb.maxX - bb.minX),
                Math.max(1.5, bb.maxY - bb.minY),
                0
              );
            }
          }
        }
      } else if (key === 'Delete' && !mod && !e.altKey && !isDragging) {
        if (e.repeat) return;
        if (multiState.items.length >= 2) {
          e.preventDefault();
          multiState.setConfirmBulkDeleteOpen(true);
        } else if (ropesState.selectedRopeId) {
          e.preventDefault();
          deleteBoardSelection([{ kind: 'rope', id: ropesState.selectedRopeId }]);
        } else if (docsState.selectedDocumentId) {
          e.preventDefault();
          docsState.requestDeleteStackConfirm(docsState.selectedDocumentId);
        } else if (photosState.selectedPhotoId) {
          e.preventDefault();
          photosState.requestDeleteConfirm(photosState.selectedPhotoId);
        } else if (notesState.selectedNoteId) {
          e.preventDefault();
          deleteBoardSelection([{ kind: 'note', id: notesState.selectedNoteId }]);
        } else if (shapesState.selectedShapeId) {
          e.preventDefault();
          deleteBoardSelection([{ kind: 'shape', id: shapesState.selectedShapeId }]);
        } else if (arrowsState.selectedArrowId) {
          e.preventDefault();
          deleteBoardSelection([{ kind: 'arrow', id: arrowsState.selectedArrowId }]);
        } else if (drawingsState.selectedStrokeId) {
          e.preventDefault();
          deleteBoardSelection([{ kind: 'annotation', id: drawingsState.selectedStrokeId }]);
        } else if (tbState.selectedTextBoxId) {
          e.preventDefault();
          deleteBoardSelection([{ kind: 'textbox', id: tbState.selectedTextBoxId }]);
        }
      } else if (
        key === 'Enter' &&
        arrowsState.interactionMode === 'create' &&
        arrowsState.activeCreationMode === 'multi-point'
      ) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('beboard:finish-multipoint-arrow'));
      } else if (key === 'Enter') {
        const selectedKind = notesState.selectedNoteId
          ? ('note' as const)
          : photosState.selectedPhotoId
            ? ('photo' as const)
            : docsState.selectedDocumentId
              ? ('document' as const)
              : null;
        const selectedTargetId =
          notesState.selectedNoteId ??
          photosState.selectedPhotoId ??
          docsState.selectedDocumentId ??
          shapesState.selectedShapeId ??
          arrowsState.selectedArrowId ??
          drawingsState.selectedStrokeId;
        if (
          selectedKind &&
          selectedTargetId &&
          shouldTriggerViewShortcut({
            selectedItemId: selectedTargetId,
            editingNoteId: notesState.editingNoteId,
            isTypingInInput,
            isDialogOpen: isDocumentDialogOpen,
            isViewerOpen: viewerState.activeViewer !== null,
            ropeMode: ropesState.ropeMode,
            isDragging,
            hasModifier: mod || e.altKey,
          })
        ) {
          e.preventDefault();
          const project = useCameraStore.getState().projectWorldToScreen;
          if (selectedKind === 'note') {
            const targetNote = notesState.notes.find((n) => n.id === selectedTargetId);
            if (targetNote) {
              const dims = getNoteDimensions(targetNote.noteSize);
              viewerState.openViewer(
                'note',
                targetNote.id,
                projectItemScreenRect(
                  targetNote.x,
                  targetNote.y,
                  dims.width,
                  dims.height,
                  project
                )
              );
            }
          } else if (selectedKind === 'photo') {
            const targetPhoto = photosState.photos.find((p) => p.id === selectedTargetId);
            if (targetPhoto) {
              const dims = getPhotoDimensions(targetPhoto.width, targetPhoto.aspect);
              viewerState.openViewer(
                'photo',
                targetPhoto.id,
                projectItemScreenRect(
                  targetPhoto.x,
                  targetPhoto.y,
                  dims.width,
                  dims.height,
                  project
                )
              );
            }
          } else {
            const targetDoc = docsState.pinnedDocs.find((d) => d.id === selectedTargetId);
            if (targetDoc) {
              const dims = getDocumentStackDimensions(
                targetDoc.width,
                targetDoc.firstPageAspect
              );
              viewerState.openViewer(
                'document',
                targetDoc.id,
                projectItemScreenRect(
                  targetDoc.x,
                  targetDoc.y,
                  dims.width,
                  dims.height,
                  project
                )
              );
            }
          }
        }
      } else if (!mod && !e.altKey && PRESET_SHORTCUTS[key] && !isDragging) {
        selectPreset(PRESET_SHORTCUTS[key]);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [undo, redo, toggleGrid, selectPreset, createNoteAt, deleteNote]);

  if (screen === 'home') {
    const home = (
      <>
        <CaseHomePage />
        <DesktopAppHost />
      </>
    );
    return isDesktopApp() ? <DesktopErrorBoundary>{home}</DesktopErrorBoundary> : home;
  }

  const workspace = (
    <main className="relative h-screen w-screen overflow-hidden bg-[var(--app-bg)]">
      <div
        inert={activeViewer !== null}
        className={
          activeViewer !== null
            ? 'pointer-events-none relative h-full w-full'
            : 'relative h-full w-full'
        }
      >
        <InvestigationBoard />
        <ActiveCaseBar />
        <Toolbar />
        <SizePanel />
        <LayersPanel />
        <ShapeInspector />
        <ArrowInspector />
        <DrawingPanel />
        <DrawingMaterialsDialog />
        <BoardTextBoxEditorOverlay />
        <NoteEditorOverlay />
        <PhotoCaptionOverlay />
        <PhotoDeleteDialog />
        <PhotoStatusToast />
        <RopeSelectionControls />
        <SelectedItemRopeBadge />
        <RopeStatusToast />
        <DocumentsDialog />
        <PagePickerDialog />
        <DocumentDeleteDialog />
        <DocumentStatusToast />
        <TextBoxStatusToast />
        <MultiSelectionBadge />
        <DeleteToast />
      </div>
      {activeViewer?.kind === 'note' && <NoteViewer />}
      {activeViewer?.kind === 'photo' && <PhotoViewer />}
      {activeViewer?.kind === 'document' && <DocumentViewer />}
      <DesktopAppHost />
    </main>
  );

  return isDesktopApp() ? <DesktopErrorBoundary>{workspace}</DesktopErrorBoundary> : workspace;
}

export default App;
