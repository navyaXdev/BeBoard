import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import stickyNoteSource from '../components/board/StickyNote.tsx?raw';
import pinnedPhotoSource from '../components/board/PinnedPhoto.tsx?raw';
import pinnedDocumentSource from '../components/board/PinnedDocument.tsx?raw';
import documentsDialogSource from '../components/ui/DocumentsDialog.tsx?raw';
import pagePickerDialogSource from '../components/ui/PagePickerDialog.tsx?raw';
import photoOverlaysSource from '../components/ui/PhotoOverlays.tsx?raw';
import documentOverlaysSource from '../components/ui/DocumentOverlays.tsx?raw';
import confirmDeleteDialogSource from '../components/ui/ConfirmDeleteDialog.tsx?raw';
import ropeOverlaysSource from '../components/ui/RopeOverlays.tsx?raw';
import cameraRigSource from '../components/board/CameraRig.tsx?raw';
import shapeInspectorSource from '../components/ui/ShapeInspector.tsx?raw';
import viewerModalSource from '../components/ui/ViewerModal.tsx?raw';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useViewerStore } from '../store/useViewerStore';
import {
  FLOATING_TOOLBAR_GAP_PX,
  FLOATING_TOOLBAR_Z_INDEX_RANGE,
  type FloatingToolbarSuppressionState,
  computeScreenRectFromPoints,
  getItemToolbarWorldAnchor,
  getRotatedItemCorners,
  isAnyModalDialogOpen,
  resolveFloatingBadgePosition,
  shouldHideFloatingToolbar,
} from './floatingToolbar';

const CLOSED_STATE: FloatingToolbarSuppressionState = {
  isViewerOpen: false,
  isDocumentsDialogOpen: false,
  hasPickerSession: false,
  confirmDeleteStackId: null,
  confirmDeleteFileId: null,
  confirmDeletePhotoId: null,
};

function getSuppressionFromStores(): FloatingToolbarSuppressionState {
  const docs = useDocumentsStore.getState();
  const photos = usePhotosStore.getState();
  const viewer = useViewerStore.getState();
  return {
    isViewerOpen: viewer.activeViewer !== null,
    isDocumentsDialogOpen: docs.isDocumentsDialogOpen,
    hasPickerSession: docs.pickerSession !== null,
    confirmDeleteStackId: docs.confirmDeleteStackId,
    confirmDeleteFileId: docs.confirmDeleteFileId,
    confirmDeletePhotoId: photos.confirmDeletePhotoId,
  };
}

describe('FLOATING_TOOLBAR_Z_INDEX_RANGE layering contract', () => {
  it('uses [18, 0] so Drei <Html> toolbars stay below HUD, popovers, dialogs, and viewers', () => {
    expect(FLOATING_TOOLBAR_Z_INDEX_RANGE).toEqual([18, 0]);
    const [maxZ, minZ] = FLOATING_TOOLBAR_Z_INDEX_RANGE;
    expect(minZ).toBeGreaterThanOrEqual(0);
    expect(maxZ).toBeGreaterThan(minZ);
    // Strict ordering against UI chrome (z-20), drawers (z-30), popovers (z-40), dialogs (z-50/z-[60]), viewers (z-[70])
    expect(maxZ).toBeLessThan(20);
    expect(maxZ).toBeLessThan(50);
    expect(maxZ).toBeLessThan(60);
    expect(maxZ).toBeLessThan(70);
  });

  it('keeps DocumentsDialog, PagePickerDialog, DocumentDeleteDialog, PhotoDeleteDialog, and ViewerModal above the toolbar z-index ceiling', () => {
    const dialogSources = [
      { path: 'src/components/ui/DocumentsDialog.tsx', src: documentsDialogSource, expectedZ: 50, pattern: /fixed inset-0 z-50/ },
      { path: 'src/components/ui/PagePickerDialog.tsx', src: pagePickerDialogSource, expectedZ: 50, pattern: /fixed inset-0 z-50/ },
      { path: 'src/components/ui/PhotoOverlays.tsx', src: photoOverlaysSource, expectedZ: 50, pattern: /zIndexClass="z-50"/ },
      { path: 'src/components/ui/DocumentOverlays.tsx', src: documentOverlaysSource, expectedZ: 60, pattern: /zIndexClass="z-\[60\]"/ },
      { path: 'src/components/ui/ConfirmDeleteDialog.tsx', src: confirmDeleteDialogSource, expectedZ: 50, pattern: /fixed inset-0 \$\{zIndexClass\}/ },
      { path: 'src/components/ui/ViewerModal.tsx', src: viewerModalSource, expectedZ: 70, pattern: /fixed inset-0 z-\[70\]/ },
    ];

    for (const { path, src, expectedZ, pattern } of dialogSources) {
      expect(src, `${path} should keep its modal backdrop z-index`).toMatch(pattern);
      expect(FLOATING_TOOLBAR_Z_INDEX_RANGE[0]).toBeLessThan(expectedZ);
    }
  });
});

describe('floating toolbar dialog suppression logic', () => {
  it('stays visible when no viewer or dialog is open', () => {
    expect(isAnyModalDialogOpen(CLOSED_STATE)).toBe(false);
    expect(shouldHideFloatingToolbar(CLOSED_STATE)).toBe(false);
  });

  it('suppresses floating toolbars for DocumentsDialog', () => {
    const next = { ...CLOSED_STATE, isDocumentsDialogOpen: true };
    expect(isAnyModalDialogOpen(next)).toBe(true);
    expect(shouldHideFloatingToolbar(next)).toBe(true);
  });

  it('suppresses floating toolbars for PagePickerDialog', () => {
    const next = { ...CLOSED_STATE, hasPickerSession: true };
    expect(isAnyModalDialogOpen(next)).toBe(true);
    expect(shouldHideFloatingToolbar(next)).toBe(true);
  });

  it('suppresses floating toolbars for DocumentDeleteDialog (stack and file confirms)', () => {
    const stackConfirm = { ...CLOSED_STATE, confirmDeleteStackId: 'stack-1' };
    expect(isAnyModalDialogOpen(stackConfirm)).toBe(true);
    expect(shouldHideFloatingToolbar(stackConfirm)).toBe(true);

    const fileConfirm = { ...CLOSED_STATE, confirmDeleteFileId: 'file-1' };
    expect(isAnyModalDialogOpen(fileConfirm)).toBe(true);
    expect(shouldHideFloatingToolbar(fileConfirm)).toBe(true);
  });

  it('suppresses floating toolbars for PhotoDeleteDialog', () => {
    const next = { ...CLOSED_STATE, confirmDeletePhotoId: 'photo-1' };
    expect(isAnyModalDialogOpen(next)).toBe(true);
    expect(shouldHideFloatingToolbar(next)).toBe(true);
  });

  it('suppresses floating toolbars while a full-screen viewer is open', () => {
    const next = { ...CLOSED_STATE, isViewerOpen: true };
    expect(isAnyModalDialogOpen(next)).toBe(false);
    expect(shouldHideFloatingToolbar(next)).toBe(true);
  });
});

describe('store-driven dialog open/close transitions preserve selection', () => {
  const initialDocState = {
    isDocumentsDialogOpen: false,
    pickerSession: null,
    confirmDeleteStackId: null,
    confirmDeleteFileId: null,
    selectedDocumentId: null,
    pinnedDocs: [] as ReturnType<typeof useDocumentsStore.getState>['pinnedDocs'],
  };

  beforeEach(() => {
    useDocumentsStore.setState({
      isDocumentsDialogOpen: false,
      pickerSession: null,
      confirmDeleteStackId: null,
      confirmDeleteFileId: null,
      pinnedDocs: [
        {
          id: 'stack-1',
          documentId: 'doc-1',
          pages: [1],
          firstPageAspect: 1.4,
          x: 0,
          y: 0,
          width: 3,
          rotation: 0,
          zIndex: 1,
          createdAt: 1,
        },
      ],
      selectedDocumentId: 'stack-1',
    });
    usePhotosStore.setState({
      photos: [
        {
          id: 'photo-1',
          imageId: 'img-1',
          caption: 'Evidence',
          x: 2,
          y: 0,
          width: 3,
          aspect: 1,
          rotation: 0,
          zIndex: 2,
          createdAt: 2,
        },
      ],
      selectedPhotoId: 'photo-1',
      confirmDeletePhotoId: null,
    });
    useViewerStore.getState().forceCloseViewerImmediate();
  });

  afterEach(() => {
    useDocumentsStore.setState(initialDocState);
    usePhotosStore.setState({
      photos: [],
      selectedPhotoId: null,
      confirmDeletePhotoId: null,
    });
    useViewerStore.getState().forceCloseViewerImmediate();
  });

  it('toggles suppression on and back off for all four dialogs without clearing selections', () => {
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(false);

    // 1. DocumentsDialog
    useDocumentsStore.getState().openDocumentsDialog();
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(true);
    useDocumentsStore.getState().closeDocumentsDialog();
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(false);
    expect(useDocumentsStore.getState().selectedDocumentId).toBe('stack-1');
    expect(usePhotosStore.getState().selectedPhotoId).toBe('photo-1');

    // 2. PagePickerDialog
    useDocumentsStore.getState().openPickerSession({
      mode: 'edit-pages',
      stackId: 'stack-1',
      documentId: 'doc-1',
      title: 'Report',
      pageCount: 3,
      initialPages: [1],
    });
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(true);
    useDocumentsStore.getState().openPickerSession(null);
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(false);
    expect(useDocumentsStore.getState().selectedDocumentId).toBe('stack-1');

    // 3. DocumentDeleteDialog (stack & file)
    useDocumentsStore.getState().requestDeleteStackConfirm('stack-1');
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(true);
    useDocumentsStore.getState().requestDeleteStackConfirm(null);
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(false);

    useDocumentsStore.getState().requestDeleteFileConfirm('doc-1');
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(true);
    useDocumentsStore.getState().requestDeleteFileConfirm(null);
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(false);
    expect(useDocumentsStore.getState().selectedDocumentId).toBe('stack-1');

    // 4. PhotoDeleteDialog (explicitly hides Photo toolbar while open and restores on cancel)
    usePhotosStore.getState().requestDeleteConfirm('photo-1');
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(true);
    usePhotosStore.getState().requestDeleteConfirm(null);
    expect(shouldHideFloatingToolbar(getSuppressionFromStores())).toBe(false);
    expect(usePhotosStore.getState().selectedPhotoId).toBe('photo-1');
  });
});

describe('board floating toolbar components wire zIndexRange, dialog guards, wrapping, and actions', () => {
  const targets = [
    {
      name: 'StickyNote',
      src: stickyNoteSource,
      guard: /isSelected && !isEditing && !isViewerOpen && !isAnyDialogOpen && \(/,
      actions: [
        'View sticky note (Enter)',
        'Zoom to note (Z)',
        'Edit sticky note',
        'Delete sticky note',
      ],
    },
    {
      name: 'PinnedPhoto',
      src: pinnedPhotoSource,
      guard: /!isEditingCaption && !isAnyDialogOpen && \(/,
      actions: [
        'View photo (Enter)',
        'Edit photo caption',
        'Zoom to photo (Z)',
        'Duplicate photo',
        'Delete photo',
      ],
    },
    {
      name: 'PinnedDocument',
      src: pinnedDocumentSource,
      guard: /!isAnyDialogOpen && \(/,
      actions: [
        'Previous page for',
        'Next page for',
        'Edit pinned pages for',
        'Duplicate',
        'Delete stack',
      ],
    },
  ];

  for (const target of targets) {
    it(`${target.name} applies zIndexRange, dialog guard, mobile-safe wrapping, and preserves actions`, () => {
      const { src } = target;
      expect(src).toContain('useIsAnyDialogOpen()');
      expect(src).toContain('zIndexRange={FLOATING_TOOLBAR_Z_INDEX_RANGE}');
      expect(src).toMatch(target.guard);
      expect(src).toContain('max-w-[calc(100vw-16px)]');
      expect(src).toContain('flex-wrap');
      expect(src).toContain('data-beboard-item-toolbar="true"');
      for (const action of target.actions) {
        expect(src).toContain(action);
      }
    });
  }
});

describe('resolveFloatingBadgePosition collision avoidance', () => {
  it('places Connected badge cleanly above a wide Document toolbar when top-left collides', () => {
    const toolbarRect = { left: 420, top: 220, right: 860, bottom: 256 };
    const badgeWidth = 108;
    const badgeHeight = 24;
    const pos = resolveFloatingBadgePosition({
      viewportWidth: 1440,
      viewportHeight: 900,
      badgeWidth,
      badgeHeight,
      itemTopLeft: { x: 470, y: 240 },
      itemBottomLeft: { x: 470, y: 520 },
      itemBottomRight: { x: 690, y: 520 },
      avoidRects: [toolbarRect],
      gap: 8,
    });

    const badgeRect = {
      left: pos.left,
      top: pos.top,
      right: pos.left + badgeWidth,
      bottom: pos.top + badgeHeight,
    };

    const overlapsWithGap =
      badgeRect.left < toolbarRect.right + 8 &&
      badgeRect.right > toolbarRect.left - 8 &&
      badgeRect.top < toolbarRect.bottom + 8 &&
      badgeRect.bottom > toolbarRect.top - 8;

    expect(overlapsWithGap).toBe(false);
    expect(badgeRect.bottom).toBeLessThanOrEqual(toolbarRect.top - 8);
  });

  it('keeps the badge above-left when the toolbar sits far enough to the right', () => {
    const toolbarRect = { left: 720, top: 240, right: 980, bottom: 276 };
    const pos = resolveFloatingBadgePosition({
      viewportWidth: 1440,
      viewportHeight: 900,
      badgeWidth: 108,
      badgeHeight: 24,
      itemTopLeft: { x: 300, y: 260 },
      itemBottomLeft: { x: 300, y: 580 },
      avoidRects: [toolbarRect],
      gap: 8,
    });

    expect(pos.left).toBe(300);
    expect(pos.top).toBe(228);
  });

  it('moves the badge below the item when the toolbar is pinned near the top viewport edge', () => {
    const toolbarRect = { left: 420, top: 14, right: 860, bottom: 50 };
    const pos = resolveFloatingBadgePosition({
      viewportWidth: 1024,
      viewportHeight: 768,
      badgeWidth: 108,
      badgeHeight: 24,
      itemTopLeft: { x: 470, y: 40 },
      itemBottomLeft: { x: 470, y: 310 },
      avoidRects: [toolbarRect],
      gap: 8,
    });

    expect(pos.top).toBeGreaterThanOrEqual(toolbarRect.bottom + 8);
    expect(pos.left).toBeGreaterThanOrEqual(12);
    expect(pos.left + 108).toBeLessThanOrEqual(1024 - 12);
  });

  it('keeps RopeOverlays using the collision-avoidance solver and dialog suppression', () => {
    expect(ropeOverlaysSource).toContain('resolveFloatingBadgePosition');
    expect(ropeOverlaysSource).toContain('getRotatedItemCorners');
    expect(ropeOverlaysSource).toContain('getItemToolbarWorldAnchor');
    expect(ropeOverlaysSource).toContain('ESTIMATED_TOOLBAR_SIZE');
    expect(ropeOverlaysSource).toContain('previousSlotRef');
    expect(ropeOverlaysSource).toContain('translate3d(');
    expect(ropeOverlaysSource).toContain('useDocumentsStore.getState().pinnedDocs');
    expect(ropeOverlaysSource).toContain('useIsAnyDialogOpen()');
    expect(ropeOverlaysSource).toContain('Connected: {count}');
  });

  it('keeps CameraRig projection zero-allocation and behind-camera safe', () => {
    expect(cameraRigSource).toContain('scratchProjVec');
    expect(cameraRigSource).toContain('scratchProjVec.z < -1 ||');
    expect(cameraRigSource).toContain('scratchProjVec.z > 1');
  });

  it('computes rotated item corners and exact toolbar world anchors for note, photo, and document', () => {
    const corners = getRotatedItemCorners(10, 5, 4, 2, 0);
    expect(corners.topLeft).toEqual({ x: 8, y: 6 });
    expect(corners.bottomRight).toEqual({ x: 12, y: 4 });

    const rotated = getRotatedItemCorners(0, 0, 4, 2, Math.PI / 2);
    expect(rotated.topLeft.x).toBeCloseTo(-1, 5);
    expect(rotated.topLeft.y).toBeCloseTo(-2, 5);

    const bounds = computeScreenRectFromPoints([
      { x: 100, y: 50 },
      { x: 220, y: 80 },
      { x: 90, y: 200 },
      { x: 210, y: 210 },
    ]);
    expect(bounds).toEqual({ left: 90, top: 50, right: 220, bottom: 210 });

    const docAnchor = getItemToolbarWorldAnchor('document', 0, 0, 4, 6, 0);
    expect(docAnchor.x).toBeCloseTo(1.92, 5);
    expect(docAnchor.y).toBeCloseTo(3.24, 5);
    expect(docAnchor.localZ).toBe(0.08);

    const noteAnchor = getItemToolbarWorldAnchor('note', 0, 0, 3.2, 3.2, 0);
    expect(noteAnchor.x).toBeCloseTo(1.54, 5);
    expect(noteAnchor.y).toBeCloseTo(1.78, 5);

    const photoAnchor = getItemToolbarWorldAnchor('photo', 0, 0, 3.0, 3.6, 0);
    expect(photoAnchor.x).toBeCloseTo(1.44, 5);
    expect(photoAnchor.y).toBeCloseTo(1.98, 5);
  });

  it('prevents rapid slot flickering with hysteresis during small pan/zoom shifts', () => {
    const toolbarRect = { left: 420, top: 220, right: 860, bottom: 256 };
    const first = resolveFloatingBadgePosition({
      viewportWidth: 1440,
      viewportHeight: 900,
      badgeWidth: 108,
      badgeHeight: 24,
      itemTopLeft: { x: 470, y: 240 },
      itemBottomLeft: { x: 470, y: 520 },
      itemBoundsRect: { left: 470, top: 240, right: 720, bottom: 520 },
      avoidRects: [toolbarRect],
      gap: FLOATING_TOOLBAR_GAP_PX,
    });
    expect(first.slot).toBe('above-toolbar');

    // Shift item slightly closer to toolbar (within 4px hysteresis buffer)
    const sticky = resolveFloatingBadgePosition({
      viewportWidth: 1440,
      viewportHeight: 900,
      badgeWidth: 108,
      badgeHeight: 24,
      itemTopLeft: { x: 470, y: 242 },
      itemBottomLeft: { x: 470, y: 522 },
      itemBoundsRect: { left: 470, top: 242, right: 720, bottom: 522 },
      avoidRects: [{ left: 420, top: 222, right: 860, bottom: 258 }],
      previousSlot: first.slot,
      hysteresisPx: 4,
      gap: FLOATING_TOOLBAR_GAP_PX,
    });
    expect(sticky.slot).toBe(first.slot);
  });

  it('keeps badge clear of multiple overlapping toolbars across desktop and tablet edges', () => {
    const viewports = [
      { w: 1920, h: 1080, mb: 96 },
      { w: 1440, h: 900, mb: 96 },
      { w: 1366, h: 768, mb: 96 },
      { w: 1280, h: 720, mb: 96 },
      { w: 1024, h: 768, mb: 96 },
      { w: 768, h: 1024, mb: 128 },
    ];

    for (const vp of viewports) {
      const tbA = { left: vp.w - 460, top: 18, right: vp.w - 20, bottom: 54 };
      const tbB = { left: vp.w - 340, top: 24, right: vp.w - 40, bottom: 60 };
      const res = resolveFloatingBadgePosition({
        viewportWidth: vp.w,
        viewportHeight: vp.h,
        badgeWidth: 108,
        badgeHeight: 24,
        itemTopLeft: { x: vp.w - 290, y: 40 },
        itemBottomLeft: { x: vp.w - 290, y: 290 },
        itemBottomRight: { x: vp.w - 60, y: 290 },
        itemBoundsRect: { left: vp.w - 290, top: 40, right: vp.w - 60, bottom: 290 },
        avoidRects: [tbA, tbB],
        gap: FLOATING_TOOLBAR_GAP_PX,
        marginX: 12,
        marginTop: 12,
        marginBottom: vp.mb,
      });

      expect(res.left).toBeGreaterThanOrEqual(12);
      expect(res.left + 108).toBeLessThanOrEqual(vp.w - 12);
      expect(res.top).toBeGreaterThanOrEqual(12);
      expect(res.top + 24).toBeLessThanOrEqual(vp.h - vp.mb);

      for (const tb of [tbA, tbB]) {
        const overlaps =
          res.left < tb.right + FLOATING_TOOLBAR_GAP_PX &&
          res.left + 108 > tb.left - FLOATING_TOOLBAR_GAP_PX &&
          res.top < tb.bottom + FLOATING_TOOLBAR_GAP_PX &&
          res.top + 24 > tb.top - FLOATING_TOOLBAR_GAP_PX;
        expect(overlaps).toBe(false);
      }
    }
  });
});

describe('ConfirmDeleteDialog and ShapeInspector UI contracts', () => {
  it('ConfirmDeleteDialog enforces alertdialog semantics, safe Cancel focus, Tab trap, and backdrop protection', () => {
    expect(confirmDeleteDialogSource).toContain('role="alertdialog"');
    expect(confirmDeleteDialogSource).toContain('aria-modal="true"');
    expect(confirmDeleteDialogSource).toContain('cancelBtnRef.current?.focus()');
    expect(confirmDeleteDialogSource).toContain("e.key === 'Tab'");
    expect(confirmDeleteDialogSource).toContain("e.key === 'Escape'");
    expect(confirmDeleteDialogSource).toContain('min-h-[44px]');
    expect(confirmDeleteDialogSource).toContain('hud-paper-stitch');
    expect(confirmDeleteDialogSource).toContain('hud-paper-sheet');
    expect(confirmDeleteDialogSource).not.toMatch(/if \(e\.target === e\.currentTarget\)[\s\S]*onConfirm/);
  });

  it('ShapeInspector keeps all shape controls inside a vertically scrollable, overflow-safe panel', () => {
    const required = [
      'Undo shape change',
      'Redo shape change',
      'Unlock shape',
      'Duplicate shape',
      'Delete shape',
      'Close shape properties',
      'Fill Color',
      'Background Color',
      'Border Color',
      'Border Width',
      'Opacity',
      'Border Style',
      'Flip Orientation',
      'Corner Roundness',
      'Width (u)',
      'Height (u)',
      'Toggle lock aspect ratio',
      'Rotation',
      'Layer Order',
      'overflow-y-auto',
      'overflow-x-hidden',
      'min-h-0',
    ];
    for (const token of required) {
      expect(shapeInspectorSource).toContain(token);
    }
  });
});
