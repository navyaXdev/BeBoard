import { useEffect } from 'react';
import { InvestigationBoard } from './components/board/InvestigationBoard';
import { Toolbar } from './components/ui/Toolbar';
import { SizePanel } from './components/ui/SizePanel';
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
import { AnnotationContextMenu } from './components/ui/AnnotationContextMenu';
import { DrawDock, DrawingStatusToast } from './components/ui/DrawDock';
import { DrawPropertiesPanel } from './components/ui/DrawPropertiesPanel';
import { DrawSelectionMiniBar } from './components/ui/DrawSelectionMiniBar';
import { DrawShortcutsDialog } from './components/ui/DrawShortcutsDialog';
import { TextBoxEditorOverlay } from './components/ui/TextBoxEditorOverlay';
import { DocumentViewer } from './components/ui/DocumentViewer';
import { NoteViewer } from './components/ui/NoteViewer';
import { PhotoViewer } from './components/ui/PhotoViewer';
import { useBoardStore } from './store/useBoardStore';
import { useCameraStore } from './store/useCameraStore';
import { useDocumentFlipStore } from './store/useDocumentFlipStore';
import { useDocumentsStore } from './store/useDocumentsStore';
import {
  ensureDrawingsBoardItemSyncSubscription,
  useDrawingsStore,
} from './store/useDrawingsStore';
import { useNotesStore } from './store/useNotesStore';
import { usePhotosStore } from './store/usePhotosStore';
import {
  ensureRopesCascadeSubscription,
  useRopesStore,
} from './store/useRopesStore';
import { useViewerStore } from './store/useViewerStore';
import { getNoteDimensions } from './types/note';
import { getPhotoDimensions } from './types/photo';
import { getDocumentStackDimensions } from './utils/documentBounds';
import { isPdfFilenameOrMime, preparePdfImport } from './utils/pdfLoader';
import {
  attachTempHandReleaseListeners,
  isInteractiveFocusElement,
  isSuspendedBoardKeyWhileDockOpen,
  resolveDrawShortcut,
  shouldActivateTempHandOnSpace,
} from './utils/drawShortcuts';
import {
  shouldTriggerNoteZoomShortcut,
  shouldTriggerViewShortcut,
} from './utils/shortcutGuard';
import { projectItemScreenRect } from './utils/viewerMath';
import { handlePhotoFileBatch } from './utils/uploadPhotos';
import { computeRenormalizedZMap, shouldRenormalizeZ } from './utils/zOrder';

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

  // Close global document/picker dialogs whenever a full-screen viewer opens so DOC stays inactive
  useEffect(() => {
    if (!activeViewer) return;
    const docsState = useDocumentsStore.getState();
    if (docsState.isDocumentsDialogOpen) docsState.closeDocumentsDialog();
    if (docsState.pickerSession) docsState.openPickerSession(null);
  }, [activeViewer]);

  // Startup z-order renormalization, photo & document orphan cleanup, and 3-store dangling rope cleanup
  useEffect(() => {
    const unsubscribeCascade = ensureRopesCascadeSubscription();
    const unsubscribeDrawingSync = ensureDrawingsBoardItemSyncSubscription();
    const notesState = useNotesStore.getState();
    const photosState = usePhotosStore.getState();
    const docsState = useDocumentsStore.getState();
    const notes = notesState.notes;
    const photos = photosState.photos;
    const docs = docsState.pinnedDocs;
    if (shouldRenormalizeZ([...notes, ...photos, ...docs])) {
      const map = computeRenormalizedZMap(notes, photos, docs);
      useNotesStore.getState().renormalizeZIndices(map);
      usePhotosStore.getState().renormalizeZIndices(map);
      useDocumentsStore.getState().renormalizeZIndices(map);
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
    useDrawingsStore.getState().syncExternalBoundArrows();
    return () => {
      unsubscribeCascade();
      unsubscribeDrawingSync();
    };
  }, []);

  // Window-level PDF & image drag-and-drop + clipboard image paste
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
    };

    const onDrop = (e: DragEvent) => {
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
      const notesState = useNotesStore.getState();
      const photosState = usePhotosStore.getState();
      if (
        useViewerStore.getState().activeViewer !== null ||
        notesState.editingNoteId !== null ||
        photosState.editingCaptionPhotoId !== null ||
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

  // Temporary Space -> Hand navigation (never gets stuck across keyup, blur, or tab switch)
  useEffect(() => {
    const releaseSpaceHand = () => {
      if (useDrawingsStore.getState().spacePanActive) {
        useDrawingsStore.getState().setSpacePanActive(false);
      }
    };

    const onSpaceKeyDown = (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.key !== 'Spacebar') return;
      const drawingsState = useDrawingsStore.getState();
      const notesState = useNotesStore.getState();
      const photosState = usePhotosStore.getState();
      const docsState = useDocumentsStore.getState();
      const ropesState = useRopesStore.getState();
      const viewerState = useViewerStore.getState();
      const camState = useCameraStore.getState();

      const isDocumentDialogOpen =
        docsState.isDocumentsDialogOpen ||
        docsState.pickerSession !== null ||
        docsState.confirmDeleteStackId !== null ||
        docsState.confirmDeleteFileId !== null;

      const isDragging =
        useBoardStore.getState().draggingHandle !== null ||
        notesState.draggingNoteId !== null ||
        photosState.draggingPhotoId !== null ||
        photosState.resizingPhotoId !== null ||
        docsState.draggingDocumentId !== null ||
        docsState.resizingDocumentId !== null ||
        ropesState.isRopeDragging ||
        drawingsState.isDrawing;

      const shouldActivate = shouldActivateTempHandOnSpace({
        dockOpen: drawingsState.isDockOpen,
        key: e.key,
        repeat: e.repeat,
        ctrlOrMeta: e.ctrlKey || e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        isAltGraph: Boolean(e.getModifierState?.('AltGraph')),
        isViewerOpen: viewerState.activeViewer !== null,
        isDialogOpen: isDocumentDialogOpen || photosState.confirmDeletePhotoId !== null,
        isShortcutsDialogOpen: drawingsState.isShortcutsDialogOpen,
        isTypingInInput: isEditableTarget(e.target),
        hasOpenEditor:
          notesState.editingNoteId !== null ||
          photosState.editingCaptionPhotoId !== null ||
          ropesState.editingLabelRopeId !== null ||
          drawingsState.editingTextBoxId !== null,
        isDragging,
        isInteractiveFocused: isInteractiveFocusElement(document.activeElement),
        isMenuOrPopoverOpen:
          camState.isViewsOpen || drawingsState.annotationContextMenu !== null,
      });

      if (shouldActivate) {
        e.preventDefault();
        drawingsState.setSpacePanActive(true);
      }
    };

    window.addEventListener('keydown', onSpaceKeyDown, true);
    const detachRelease = attachTempHandReleaseListeners(window, document, releaseSpaceHand);
    return () => {
      window.removeEventListener('keydown', onSpaceKeyDown, true);
      detachRelease();
    };
  }, []);

  // Global keyboard shortcuts (strictly guarded while typing, editing, confirming, or dragging)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isTypingInInput = isEditableTarget(e.target);
      const notesState = useNotesStore.getState();
      const photosState = usePhotosStore.getState();

      const ropesState = useRopesStore.getState();
      const docsState = useDocumentsStore.getState();
      const drawingsState = useDrawingsStore.getState();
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
        photosState.confirmDeletePhotoId !== null ||
        ropesState.editingLabelRopeId !== null ||
        drawingsState.editingTextBoxId !== null ||
        isDocumentDialogOpen ||
        isTypingInInput
      ) {
        return;
      }

      if (e.key === 'Escape' && drawingsState.isShortcutsDialogOpen) {
        e.preventDefault();
        drawingsState.setShortcutsDialogOpen(false);
        return;
      }

      if (e.key === 'Escape' && ropesState.ropeMode) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        ropesState.setRopeMode(false);
        return;
      }

      // Draw Dock Escape chain: cancel gesture -> close context menu -> close mobile sheet -> restore/select -> deselect (NEVER closes Dock)
      if (
        e.key === 'Escape' &&
        !useCameraStore.getState().isViewsOpen &&
        drawingsState.isDockOpen
      ) {
        const action = drawingsState.handleDockEscape(false);
        if (action !== 'none') {
          e.preventDefault();
        }
        return;
      }

      if (
        e.key === 'Escape' &&
        !useCameraStore.getState().isViewsOpen &&
        docsState.selectedDocumentId !== null
      ) {
        e.preventDefault();
        docsState.clearDocumentSelection();
        return;
      }

      const isDragging =
        useBoardStore.getState().draggingHandle !== null ||
        notesState.draggingNoteId !== null ||
        photosState.draggingPhotoId !== null ||
        photosState.resizingPhotoId !== null ||
        docsState.draggingDocumentId !== null ||
        docsState.resizingDocumentId !== null ||
        ropesState.isRopeDragging ||
        drawingsState.isDrawing;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;
      const isAltGraph = Boolean(e.getModifierState?.('AltGraph'));

      const dockAction = resolveDrawShortcut({
        dockOpen: drawingsState.isDockOpen,
        key,
        code: e.code,
        ctrlOrMeta: mod,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        isAltGraph,
        isDragging,
        isViewerOpen: viewerState.activeViewer !== null,
        isDialogOpen: isDocumentDialogOpen || photosState.confirmDeletePhotoId !== null,
        isShortcutsDialogOpen: drawingsState.isShortcutsDialogOpen,
        isTypingInInput,
        hasOpenEditor:
          notesState.editingNoteId !== null ||
          photosState.editingCaptionPhotoId !== null ||
          ropesState.editingLabelRopeId !== null ||
          drawingsState.editingTextBoxId !== null,
        selectedAnnotationCount: drawingsState.selectedAnnotationIds.length,
        hasCopiedStyle: drawingsState.copiedStyle !== null,
        hasHigherPriorityBoardItemSelection: Boolean(
          ropesState.selectedRopeId ||
            docsState.selectedDocumentId ||
            photosState.selectedPhotoId ||
            notesState.selectedNoteId
        ),
      });

      if (dockAction) {
        e.preventDefault();
        switch (dockAction.type) {
          case 'closeShortcutsDialog':
            drawingsState.setShortcutsDialogOpen(false);
            break;
          case 'toggleShortcutsDialog':
            drawingsState.setShortcutsDialogOpen(!drawingsState.isShortcutsDialogOpen);
            break;
          case 'undoDrawing':
            drawingsState.undoStroke();
            break;
          case 'redoDrawing':
            drawingsState.redoStroke();
            break;
          case 'undoBoardSize':
            undo();
            break;
          case 'redoBoardSize':
            redo();
            break;
          case 'toggleLock':
            drawingsState.setToolLocked(!drawingsState.toolLocked);
            break;
          case 'toggleHand':
            drawingsState.toggleHandTool();
            break;
          case 'toggleEraser':
            drawingsState.toggleEraserTool();
            break;
          case 'selectDockTool': {
            ropesState.setRopeMode(false);
            notesState.selectNote(null);
            photosState.selectPhoto(null);
            docsState.clearDocumentSelection();
            ropesState.selectRope(null);
            if (dockAction.tool === 'draw') {
              drawingsState.setActiveTool(drawingsState.activeBrush);
            } else {
              drawingsState.setActiveTool(dockAction.tool);
            }
            break;
          }
          case 'openImagePicker':
            useBoardStore.getState().setSizePanelOpen(false);
            window.dispatchEvent(new CustomEvent('beboard:open-photo-picker'));
            break;
          case 'copyStyle':
            drawingsState.copySelectedStyle();
            break;
          case 'pasteStyle':
            drawingsState.pasteStyleToSelected();
            break;
          case 'duplicateAnnotations':
            drawingsState.duplicateSelectedAnnotations(useBoardStore.getState().bounds);
            break;
          case 'selectAllAnnotations':
            drawingsState.selectAllAnnotations();
            break;
          case 'deleteAnnotations':
            drawingsState.deleteSelectedAnnotations();
            break;
          case 'cameraPreset':
            selectPreset(dockAction.preset);
            break;
        }
        return;
      }

      if (isAltGraph || drawingsState.isShortcutsDialogOpen) {
        return;
      }

      // Arrow keys move selected photo or document stack cleanly without moving the camera
      if (
        !mod &&
        !e.altKey &&
        !isDragging &&
        (photosState.selectedPhotoId || docsState.selectedDocumentId) &&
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
        } else {
          photosState.nudgeSelectedPhoto(dx, dy, useBoardStore.getState().bounds);
        }
        return;
      }

      // Suspend conflicting board shortcuts (`R`, `D`, `P`, `1`–`6`) while Draw Dock is open
      if (isSuspendedBoardKeyWhileDockOpen(key, drawingsState.isDockOpen)) {
        return;
      }

      if (key.toLowerCase() === 'g' && !mod && !e.altKey) {
        toggleGrid();
      } else if (key.toLowerCase() === 'n' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        drawingsState.closeDock();
        ropesState.setRopeMode(false);
        ropesState.selectRope(null);
        photosState.selectPhoto(null);
        const getCenter = useCameraStore.getState().getBoardCenterPoint;
        const center = getCenter ? getCenter() : { x: 0, y: 0 };
        const currentBounds = useBoardStore.getState().bounds;
        createNoteAt(center?.x ?? 0, center?.y ?? 0, currentBounds);
      } else if (key.toLowerCase() === 'p' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        drawingsState.closeDock();
        ropesState.setRopeMode(false);
        ropesState.selectRope(null);
        window.dispatchEvent(new CustomEvent('beboard:open-photo-picker'));
      } else if (key.toLowerCase() === 'r' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        drawingsState.closeDock();
        notesState.selectNote(null);
        photosState.selectPhoto(null);
        docsState.selectDocument(null);
        ropesState.toggleRopeMode();
      } else if (key.toLowerCase() === 'd' && !mod && !e.altKey && !isDragging) {
        e.preventDefault();
        drawingsState.closeDock();
        ropesState.setRopeMode(false);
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
          docsState.selectedDocumentId;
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
          }
        }
      } else if (key === 'Delete' && !mod && !e.altKey && !isDragging) {
        if (ropesState.selectedRopeId) {
          e.preventDefault();
          ropesState.deleteRope(ropesState.selectedRopeId);
        } else if (drawingsState.selectedAnnotationIds.length > 0) {
          e.preventDefault();
          drawingsState.deleteSelectedAnnotations();
        } else if (docsState.selectedDocumentId) {
          e.preventDefault();
          docsState.requestDeleteStackConfirm(docsState.selectedDocumentId);
        } else if (photosState.selectedPhotoId) {
          e.preventDefault();
          photosState.requestDeleteConfirm(photosState.selectedPhotoId);
        } else if (notesState.selectedNoteId) {
          e.preventDefault();
          deleteNote(notesState.selectedNoteId);
        }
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
          docsState.selectedDocumentId;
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
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [undo, redo, toggleGrid, selectPreset, createNoteAt, deleteNote]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#060908]">
      <div
        inert={activeViewer !== null}
        className={
          activeViewer !== null
            ? 'pointer-events-none relative h-full w-full'
            : 'relative h-full w-full'
        }
      >
        <InvestigationBoard />
        <Toolbar />
        <DrawDock />
        <DrawPropertiesPanel />
        <DrawSelectionMiniBar />
        <SizePanel />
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
        <TextBoxEditorOverlay />
        <AnnotationContextMenu />
        <DrawShortcutsDialog />
        <DrawingStatusToast />
      </div>
      {activeViewer?.kind === 'note' && <NoteViewer />}
      {activeViewer?.kind === 'photo' && <PhotoViewer />}
      {activeViewer?.kind === 'document' && <DocumentViewer />}
    </main>
  );
}

export default App;
