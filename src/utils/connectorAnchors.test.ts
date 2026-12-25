import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArrowsStore } from '../store/useArrowsStore';
import { useBoardStore } from '../store/useBoardStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useLayerHistoryStore } from '../store/useLayerHistoryStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { ARROWS_STORAGE_KEY } from '../types/arrow';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  ARROW_SNAP_PREFS_STORAGE_KEY,
  CONNECTOR_ANCHOR_SPECS,
  type ConnectorTargetBounds,
} from '../types/connector';
import { NEW_NOTE_FORMAT, getNoteDimensions } from '../types/note';
import {
  buildEndpointAttachment,
  clearConnectorObjectAdaptersForTests,
  computeObjectAnchors,
  emitConnectorObjectChanged,
  emitConnectorObjectDeleted,
  findBestMagneticSnap,
  registerConnectorObjectAdapter,
  resolveTargetAnchorPoint,
} from './connectorAnchors';
import {
  ensureDefaultConnectorAdaptersRegistered,
  resetConnectorAdaptersRegistrationForTests,
} from './connectorAdapters';
import { buildSmartElbowPolyline } from './connectorRouting';
import { resetZOrderWatermarkForTests } from './zOrder';

function installMockStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  const storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  } as Storage;
  vi.stubGlobal('window', { localStorage: storage });
  return map;
}

describe('BeBoard Smart Magnetic Connectors System', () => {
  beforeEach(() => {
    installMockStorage();
    resetZOrderWatermarkForTests();
    clearConnectorObjectAdaptersForTests();
    resetConnectorAdaptersRegistrationForTests();
    ensureDefaultConnectorAdaptersRegistered();

    useBoardStore.setState({ bounds: { ...DEFAULT_BOUNDS }, past: [], future: [] });
    useLayerHistoryStore.setState({ past: [], future: [], hoveredLayerItem: null });
    useNotesStore.setState({ notes: [], selectedNoteId: null, metadataParsedOk: true });
    usePhotosStore.setState({ photos: [], selectedPhotoId: null, metadataParsedOk: true });
    useDocumentsStore.setState({
      pinnedDocs: [],
      files: [],
      selectedDocumentId: null,
      metadataParsedOk: true,
    });
    useTextBoxesStore.setState({
      textBoxes: [],
      past: [],
      future: [],
      selectedTextBoxId: null,
      editingTextBoxId: null,
      metadataParsedOk: true,
    });
    useShapesStore.setState({
      shapes: [],
      customShapes: [],
      past: [],
      future: [],
      selectedShapeId: null,
      metadataParsedOk: true,
    });
    useArrowsStore.setState({
      arrows: [],
      past: [],
      future: [],
      metadataParsedOk: true,
      snapEnabled: true,
      snapRadius: 0.75,
      isArrowsPopoverOpen: false,
      activeCreationMode: null,
      interactionMode: 'select',
      selectedArrowId: null,
      selectedNodeIndex: null,
      selectedSegmentIndex: null,
      draggingArrowId: null,
      editingNodeRef: null,
      gestureBeforeSnapshot: null,
      isCreatingOnCanvas: false,
      statusMessage: null,
    });
  });

  afterEach(() => {
    clearConnectorObjectAdaptersForTests();
    resetConnectorAdaptersRegistrationForTests();
    ensureDefaultConnectorAdaptersRegistered();
  });

  it('computes all 9 standard anchors accurately under resize and rotation and respects frontmost zIndex priority', () => {
    const target: ConnectorTargetBounds = {
      id: 'shape-rot',
      kind: 'shape',
      label: 'Rectangle',
      x: 2,
      y: 1,
      width: 4,
      height: 2,
      rotation: Math.PI / 2, // 90 deg CCW: local +X -> world +Y, local +Y -> world -X
      zIndex: 5,
    };

    const anchors = computeObjectAnchors(target);
    expect(anchors).toHaveLength(9);
    expect(anchors.map((a) => a.anchorId)).toEqual(
      CONNECTOR_ANCHOR_SPECS.map((s) => s.id)
    );

    const byId = new Map(anchors.map((a) => [a.anchorId, a]));
    // Right center local (+2, 0) rotated +90 deg -> (0, +2) => world (2, 3)
    expect(byId.get('right-center')!.x).toBeCloseTo(2, 5);
    expect(byId.get('right-center')!.y).toBeCloseTo(3, 5);
    expect(byId.get('right-center')!.normalX).toBeCloseTo(0, 5);
    expect(byId.get('right-center')!.normalY).toBeCloseTo(1, 5);

    // Top-left local (-2, +1) rotated +90 deg -> (-1, -2) => world (1, -1)
    expect(byId.get('top-left')!.x).toBeCloseTo(1, 5);
    expect(byId.get('top-left')!.y).toBeCloseTo(-1, 5);

    // Center stays exact center
    expect(byId.get('center')!.x).toBeCloseTo(2, 5);
    expect(byId.get('center')!.y).toBeCloseTo(1, 5);

    // Overlapping targets: frontmost zIndex wins instead of snapping through to object behind
    const backTarget: ConnectorTargetBounds = {
      id: 'back-card',
      kind: 'note',
      label: 'Back Note',
      x: 0,
      y: 0,
      width: 3,
      height: 3,
      rotation: 0,
      zIndex: 2,
    };
    const frontTarget: ConnectorTargetBounds = {
      id: 'front-card',
      kind: 'note',
      label: 'Front Note',
      x: 0.2,
      y: 0.1,
      width: 2.4,
      height: 2.4,
      rotation: 0,
      zIndex: 10,
    };

    const overlapSnap = findBestMagneticSnap(0.2, 1.25, 0.75, {
      targets: [backTarget, frontTarget],
    });
    expect(overlapSnap?.target.id).toBe('front-card');
    expect(overlapSnap?.anchor.anchorId).toBe('boundary');
    expect(overlapSnap?.anchor.x).toBeCloseTo(0.2, 4);
    expect(overlapSnap?.anchor.y).toBeCloseTo(1.3, 4);

    // Configurable snapRadius cleanly rejects points outside radius
    expect(findBestMagneticSnap(3.0, 0, 0.5, { targets: [backTarget] })).toBeNull();
    const wideSnap = findBestMagneticSnap(3.0, 0, 1.6, { targets: [backTarget] });
    expect(wideSnap?.anchor.anchorId).toBe('boundary');
    expect(wideSnap?.anchor.x).toBeCloseTo(1.5, 4);
    expect(wideSnap?.anchor.y).toBeCloseTo(0, 4);
  });

  it('persists snap preferences cleanly without creating undo history entries', () => {
    const store = useArrowsStore.getState();
    store.setSnapEnabled(false);
    store.setSnapRadius(1.25);

    expect(useArrowsStore.getState().past).toHaveLength(0);
    expect(useArrowsStore.getState().snapEnabled).toBe(false);
    expect(useArrowsStore.getState().snapRadius).toBeCloseTo(1.25, 4);

    const savedRaw = window.localStorage.getItem(ARROW_SNAP_PREFS_STORAGE_KEY);
    expect(savedRaw).not.toBeNull();
    expect(JSON.parse(savedRaw!)).toEqual({ snapEnabled: false, snapRadius: 1.25 });
  });

  it('connects magnetically across Sticky Notes, Photos, Documents, TextBoxes, Built-in Shapes, Custom SVG Shapes, and future adapters', () => {
    // 1. Sticky Note
    useNotesStore.setState({
      notes: [
        {
          id: 'note-1',
          text: 'Suspect A',
          color: 'yellow',
          x: -6,
          y: 2,
          rotation: 0,
          zIndex: 1,
          createdAt: 1,
          ...NEW_NOTE_FORMAT,
          runs: [],
          blocks: [],
        },
      ],
    });

    // 2. Pinned Photo
    usePhotosStore.setState({
      photos: [
        {
          id: 'photo-1',
          imageId: 'img-1',
          caption: 'Evidence Photo',
          x: -2,
          y: 2,
          width: 3,
          aspect: 1.5,
          rotation: 0,
          zIndex: 2,
          createdAt: 2,
        },
      ],
    });

    // 3. Pinned Document
    useDocumentsStore.setState({
      files: [
        {
          id: 'file-1',
          title: 'Case Report',
          pageCount: 3,
          byteSize: 1024,
          createdAt: 1,
        },
      ],
      pinnedDocs: [
        {
          id: 'doc-1',
          documentId: 'file-1',
          pages: [1],
          x: 3,
          y: 2,
          width: 2.4,
          firstPageAspect: 1.4,
          rotation: 0,
          zIndex: 3,
          createdAt: 3,
        },
      ],
    });

    // 4. TextBox
    useTextBoxesStore.setState({
      textBoxes: [
        {
          id: 'tb-1',
          text: 'Timeline Clue',
          x: -6,
          y: -2,
          width: 3,
          height: 1.2,
          fontSize: 0.4,
          color: '#F2F0E6',
          fontFamily: 'barlow-condensed',
          bold: false,
          italic: false,
          underline: false,
          strike: false,
          textStyle: 'normal',
          align: 'left',
          backgroundColor: null,
          borderStyle: 'none',
          borderColor: '#EADBB8',
          textStrokeColor: null,
          runs: [],
          blocks: [{ type: 'text', checked: false }],
          zIndex: 4,
          createdAt: 4,
        },
      ],
    });

    // 5 & 6. Built-in Shape + Custom SVG Shape
    useShapesStore.setState({
      customShapes: [
        {
          id: 'custom-svg-1',
          name: 'Custom Badge',
          format: 'svg',
          svgMarkup: '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/></svg>',
          viewBoxMinX: 0,
          viewBoxMinY: 0,
          viewBoxWidth: 100,
          viewBoxHeight: 100,
          aspect: 1,
          createdAt: 1,
        },
      ],
      shapes: [
        {
          id: 'shape-built',
          shapeType: 'builtin',
          builtInKind: 'rectangle',
          x: -1,
          y: -2,
          width: 2.6,
          height: 1.8,
          rotation: 0,
          fillColor: '#4F9D69',
          backgroundColor: null,
          strokeColor: '#F2F0E6',
          strokeWidth: 0.04,
          opacity: 1,
          strokeDash: 'solid',
          arrowheadScale: 1,
          curveAmount: 0.25,
          cornerRadiusRatio: 0,
          lockAspect: false,
          locked: false,
          zIndex: 5,
          createdAt: 5,
        },
        {
          id: 'shape-custom',
          shapeType: 'custom',
          customShapeId: 'custom-svg-1',
          x: 4,
          y: -2,
          width: 2.2,
          height: 2.2,
          rotation: 0,
          fillColor: '#C9A46A',
          backgroundColor: null,
          strokeColor: '#F2F0E6',
          strokeWidth: 0.04,
          opacity: 1,
          strokeDash: 'solid',
          arrowheadScale: 1,
          curveAmount: 0,
          cornerRadiusRatio: 0,
          lockAspect: true,
          locked: false,
          zIndex: 6,
          createdAt: 6,
        },
      ],
    });

    // 7. Future extensible board object adapter
    let futureBox = { x: 6, y: 0, w: 2, h: 1.4, rot: 0, z: 7 };
    registerConnectorObjectAdapter({
      kind: 'future-evidence-card',
      listTargets: () => [
        {
          id: 'future-1',
          kind: 'future-evidence-card',
          label: 'Evidence Card',
          x: futureBox.x,
          y: futureBox.y,
          width: futureBox.w,
          height: futureBox.h,
          rotation: futureBox.rot,
          zIndex: futureBox.z,
        },
      ],
      getTarget: (id) =>
        id === 'future-1'
          ? {
              id: 'future-1',
              kind: 'future-evidence-card',
              label: 'Evidence Card',
              x: futureBox.x,
              y: futureBox.y,
              width: futureBox.w,
              height: futureBox.h,
              rotation: futureBox.rot,
              zIndex: futureBox.z,
            }
          : null,
    });

    const arrowsStore = useArrowsStore.getState();

    // Connect Note -> Photo
    const noteSnap = findBestMagneticSnap(-4.8, 2, 0.75)!;
    const photoSnap = findBestMagneticSnap(-3.5, 2, 0.75)!;
    expect(noteSnap.target.kind).toBe('note');
    expect(photoSnap.target.kind).toBe('photo');

    const aNotePhoto = arrowsStore.createSimpleArrow(
      'straight',
      noteSnap.anchor,
      photoSnap.anchor,
      DEFAULT_BOUNDS,
      {
        startConnection: buildEndpointAttachment(noteSnap.target, noteSnap.anchor),
        endConnection: buildEndpointAttachment(photoSnap.target, photoSnap.anchor),
      }
    )!;

    // Move & resize Photo: arrow end updates reactively!
    usePhotosStore.getState().movePhotoTo('photo-1', -1, 2.5, DEFAULT_BOUNDS);
    usePhotosStore.getState().resizePhotoTo('photo-1', 4.0, DEFAULT_BOUNDS);
    const updatedPhoto = usePhotosStore.getState().photos[0];
    const updatedNotePhotoArrow = useArrowsStore
      .getState()
      .arrows.find((a) => a.id === aNotePhoto.id)!;
    expect(updatedNotePhotoArrow.nodes[1].x).toBeCloseTo(
      updatedPhoto.x - updatedPhoto.width / 2,
      4
    );
    expect(updatedNotePhotoArrow.nodes[1].y).toBeCloseTo(updatedPhoto.y, 4);

    // Move & resize Sticky Note: arrow start updates reactively!
    useNotesStore.getState().moveNoteTo('note-1', -7, 1.5, DEFAULT_BOUNDS);
    useNotesStore.getState().updateNote('note-1', { noteSize: 'large' }, DEFAULT_BOUNDS);
    const updatedNote = useNotesStore.getState().notes[0];
    const updatedNoteDims = getNoteDimensions(updatedNote.noteSize);
    const arrowAfterNoteResize = useArrowsStore
      .getState()
      .arrows.find((a) => a.id === aNotePhoto.id)!;
    expect(arrowAfterNoteResize.nodes[0].x).toBeCloseTo(
      updatedNote.x + updatedNoteDims.width / 2,
      4
    );
    expect(arrowAfterNoteResize.nodes[0].y).toBeCloseTo(updatedNote.y, 4);

    // Connect Document -> Built-in Shape & Custom SVG Shape -> TextBox & Future Object
    const docSnap = findBestMagneticSnap(3, 0.3, 0.9)!;
    expect(docSnap.target.kind).toBe('document');
    const aDocShape = arrowsStore.createSimpleArrow(
      'elbow',
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      DEFAULT_BOUNDS
    )!;
    useArrowsStore
      .getState()
      .connectArrowEndpoint(aDocShape.id, 'start', 'document', 'doc-1', 'bottom-center');
    useArrowsStore
      .getState()
      .connectArrowEndpoint(aDocShape.id, 'end', 'shape', 'shape-built', 'top-center');

    // Rotate built-in shape 90 degrees and move Document: arrow tracks rotated top-center accurately
    useShapesStore.getState().rotateShapeTo('shape-built', Math.PI / 2);
    useDocumentsStore.getState().moveDocumentTo('doc-1', 4.5, 2.2, DEFAULT_BOUNDS);
    const rotShape = useShapesStore.getState().shapes.find((s) => s.id === 'shape-built')!;
    const aDocShapeAfter = useArrowsStore
      .getState()
      .arrows.find((a) => a.id === aDocShape.id)!;
    // top-center of rotated shape (height 1.8, +90deg -> (-0.9, 0))
    const lastIdx = aDocShapeAfter.nodes.length - 1;
    expect(aDocShapeAfter.nodes[lastIdx].x).toBeCloseTo(rotShape.x - 0.9, 4);
    expect(aDocShapeAfter.nodes[lastIdx].y).toBeCloseTo(rotShape.y, 4);

    // Custom SVG Shape & TextBox & Future custom adapter sync
    const aCustomTb = arrowsStore.createSimpleArrow(
      'curved',
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      DEFAULT_BOUNDS
    )!;
    useArrowsStore
      .getState()
      .connectArrowEndpoint(aCustomTb.id, 'start', 'shape', 'shape-custom', 'left-center');
    useArrowsStore
      .getState()
      .connectArrowEndpoint(aCustomTb.id, 'end', 'textbox', 'tb-1', 'right-center');
    useTextBoxesStore.getState().moveTextBoxTo('tb-1', -4.5, -2.5, DEFAULT_BOUNDS);
    const movedTb = useTextBoxesStore.getState().textBoxes[0];
    const afterTbMove = useArrowsStore.getState().arrows.find((a) => a.id === aCustomTb.id)!;
    expect(afterTbMove.nodes[afterTbMove.nodes.length - 1].x).toBeCloseTo(
      movedTb.x + movedTb.width / 2,
      4
    );

    const aFuture = arrowsStore.createSimpleArrow(
      'straight',
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      DEFAULT_BOUNDS
    )!;
    useArrowsStore
      .getState()
      .connectArrowEndpoint(aFuture.id, 'end', 'future-evidence-card', 'future-1', 'top-right');
    futureBox = { x: 5.5, y: 1.2, w: 2.4, h: 1.6, rot: 0, z: 7 };
    emitConnectorObjectChanged('future-evidence-card', 'future-1');
    const afterFutureMove = useArrowsStore.getState().arrows.find((a) => a.id === aFuture.id)!;
    expect(afterFutureMove.nodes[1].x).toBeCloseTo(5.5 + 1.2, 4);
    expect(afterFutureMove.nodes[1].y).toBeCloseTo(1.2 + 0.8, 4);

    // Deleting an object safely detaches connected endpoints keeping lastValidX/lastValidY
    const savedX = afterFutureMove.nodes[1].x;
    const savedY = afterFutureMove.nodes[1].y;
    emitConnectorObjectDeleted('future-evidence-card', 'future-1');
    const afterFutureDelete = useArrowsStore.getState().arrows.find((a) => a.id === aFuture.id)!;
    expect(afterFutureDelete.endConnection).toBeNull();
    expect(afterFutureDelete.nodes[1].x).toBeCloseTo(savedX, 4);
    expect(afterFutureDelete.nodes[1].y).toBeCloseTo(savedY, 4);

    // Deleting Shape via store also detaches arrow safely
    const savedShapeX = aDocShapeAfter.nodes[lastIdx].x;
    const savedShapeY = aDocShapeAfter.nodes[lastIdx].y;
    useShapesStore.getState().deleteShape('shape-built');
    const afterShapeDelete = useArrowsStore.getState().arrows.find((a) => a.id === aDocShape.id)!;
    expect(afterShapeDelete.endConnection).toBeNull();
    expect(afterShapeDelete.startConnection?.targetId).toBe('doc-1');
    expect(afterShapeDelete.nodes[afterShapeDelete.nodes.length - 1].x).toBeCloseTo(
      savedShapeX,
      4
    );
    expect(afterShapeDelete.nodes[afterShapeDelete.nodes.length - 1].y).toBeCloseTo(
      savedShapeY,
      4
    );
  });

  it('supports smart Direct, obstacle-avoiding Elbow, Curved, and Manual routing modes + reconnect/detach/undo/reload/branches', () => {
    useNotesStore.setState({
      notes: [
        {
          id: 'n-left',
          text: 'Left Box',
          color: 'yellow',
          x: -3,
          y: 0,
          rotation: 0,
          zIndex: 1,
          createdAt: 1,
          ...NEW_NOTE_FORMAT,
          runs: [],
          blocks: [],
        },
        {
          id: 'n-right',
          text: 'Right Box',
          color: 'blue',
          x: 3,
          y: 0,
          rotation: 0,
          zIndex: 2,
          createdAt: 2,
          ...NEW_NOTE_FORMAT,
          runs: [],
          blocks: [],
        },
      ],
    });

    const leftDims = getNoteDimensions(NEW_NOTE_FORMAT.noteSize);
    const leftSnap = findBestMagneticSnap(-3 + leftDims.width / 2, 0, 0.5)!;
    const rightSnap = findBestMagneticSnap(3 - leftDims.width / 2, 0, 0.5)!;

    // Obstacle-avoiding elbow routing when connecting Left-side of Left Box to Right-side of Right Box
    const leftInner = resolveTargetAnchorPoint(leftSnap.target, 'left-center');
    const rightInner = resolveTargetAnchorPoint(rightSnap.target, 'right-center');
    const elbowPoly = buildSmartElbowPolyline({
      start: leftInner,
      end: rightInner,
      startAnchor: leftInner,
      endAnchor: rightInner,
      startTarget: leftSnap.target,
      endTarget: rightSnap.target,
    });
    expect(elbowPoly.length).toBeGreaterThanOrEqual(4);
    // Departs along left normal (-X) before turning around boxes
    expect(elbowPoly[1].x).toBeLessThan(leftInner.x);
    expect(elbowPoly[elbowPoly.length - 2].x).toBeGreaterThan(rightInner.x);

    const arrow = useArrowsStore.getState().createSimpleArrow(
      'elbow',
      leftSnap.anchor,
      rightSnap.anchor,
      DEFAULT_BOUNDS,
      {
        routingMode: 'elbow',
        startConnection: buildEndpointAttachment(leftSnap.target, leftSnap.anchor),
        endConnection: buildEndpointAttachment(rightSnap.target, rightSnap.anchor),
      }
    )!;
    expect(arrow.routingMode).toBe('elbow');

    // Switch to Curved -> anchor normals drive cubic Bezier tangents
    useArrowsStore.getState().setRoutingMode(arrow.id, 'curved');
    const curvedArrow = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    expect(curvedArrow.segments[0].kind).toBe('curved');
    expect(curvedArrow.nodes[0].handleOut!.dx).toBeGreaterThan(0);
    expect(curvedArrow.nodes[1].handleIn!.dx).toBeLessThan(0);

    // Switch to Direct -> clean 2-node straight line
    useArrowsStore.getState().setRoutingMode(arrow.id, 'direct');
    const directArrow = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    expect(directArrow.nodes).toHaveLength(2);
    expect(directArrow.segments[0].kind).toBe('straight');

    // Manual routing preserves middle waypoint when target moves
    useArrowsStore.getState().setRoutingMode(arrow.id, 'manual');
    useArrowsStore.getState().insertPointAt(arrow.id, 0, 0.5);
    useArrowsStore.getState().startNodeEdit(arrow.id, 1, 'node');
    useArrowsStore.getState().moveNodeOrHandle(arrow.id, 1, 'node', 0, 2.25, DEFAULT_BOUNDS);
    useArrowsStore.getState().endNodeEdit();

    useNotesStore.getState().moveNoteTo('n-right', 4, 1.0, DEFAULT_BOUNDS);
    const manualAfterMove = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    expect(manualAfterMove.nodes).toHaveLength(3);
    expect(manualAfterMove.nodes[1].y).toBeCloseTo(2.25, 4);
    expect(manualAfterMove.nodes[2].y).toBeCloseTo(1.0, 4);

    // Branch arrow attaches its root to parent arrow (attachment) and its tip (endConnection) to n-right
    const branch = useArrowsStore.getState().createBranchArrow(
      arrow.id,
      { x: 0, y: 2.25 },
      { x: 4, y: 2.2 },
      DEFAULT_BOUNDS,
      {
        endConnection: {
          targetId: 'n-right',
          targetKind: 'note',
          anchorId: 'top-center',
          localOffsetX: 0,
          localOffsetY: 0.5,
          lastValidX: 4,
          lastValidY: 2.2,
        },
      }
    )!;
    expect(branch.attachment?.parentArrowId).toBe(arrow.id);
    expect(branch.startConnection).toBeNull();
    expect(branch.endConnection?.targetId).toBe('n-right');

    // Move n-right: branch endConnection updates cleanly without affecting branch root attachment!
    useNotesStore.getState().moveNoteTo('n-right', 4.5, -1.0, DEFAULT_BOUNDS);
    const branchAfter = useArrowsStore.getState().arrows.find((a) => a.id === branch.id)!;
    expect(branchAfter.attachment?.parentArrowId).toBe(arrow.id);
    expect(branchAfter.nodes[branchAfter.nodes.length - 1].x).toBeCloseTo(4.5, 4);
    expect(branchAfter.nodes[branchAfter.nodes.length - 1].y).toBeCloseTo(
      -1.0 + leftDims.height / 2,
      4
    );

    // Detach + Undo/Redo + Storage reload round trip
    useArrowsStore.getState().detachArrowEndpoint(arrow.id, 'end');
    expect(useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!.endConnection).toBeNull();
    expect(useArrowsStore.getState().undo()).toBe(true);
    expect(useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!.endConnection?.targetId).toBe('n-right');

    // Reload from localStorage + reconcile missing target keeps lastValidX/lastValidY
    const savedArrows = window.localStorage.getItem(ARROWS_STORAGE_KEY);
    expect(savedArrows).toContain('n-right');
    useNotesStore.setState({ notes: [] });
    useArrowsStore.getState().hydrateFromStorage();
    useArrowsStore.getState().reconcileMissingConnections();
    const reconciled = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    expect(reconciled.startConnection).toBeNull();
    expect(reconciled.endConnection).toBeNull();
    expect(reconciled.nodes[2].x).toBeCloseTo(4.5 - leftDims.width / 2, 4);
  });

  it('snaps anywhere continuously along edges and tracks dynamic pointer movement without preset jumping', () => {
    useNotesStore.setState({
      notes: [
        {
          id: 'note-free',
          text: 'Free boundary note',
          color: 'yellow',
          x: 0,
          y: 0,
          rotation: 0,
          zIndex: 2,
          createdAt: 1,
          ...NEW_NOTE_FORMAT,
          noteSize: 'medium', // 2.4 x 2.4 -> hw = 1.2, hh = 1.2
          runs: [],
          blocks: [],
        },
      ],
    });

    // Sweep pointer along top edge across intermediate positions
    const samples = [-0.85, -0.37, 0.19, 0.73];
    for (const sx of samples) {
      const snap = findBestMagneticSnap(sx, 1.45, 0.6)!;
      expect(snap.target.id).toBe('note-free');
      expect(snap.anchor.anchorId).toBe('boundary');
      expect(snap.anchor.x).toBeCloseTo(sx, 4);
      expect(snap.anchor.y).toBeCloseTo(1.2, 4);
      expect(snap.anchor.normalX).toBeCloseTo(0, 4);
      expect(snap.anchor.normalY).toBeCloseTo(1, 4);
    }

    // Dynamic endpoint drag updates arrow attachment continuously and persists through Undo/Redo & reload
    const arrow = useArrowsStore
      .getState()
      .createSimpleArrow('straight', { x: -4, y: 0 }, { x: -2, y: 1 }, DEFAULT_BOUNDS)!;
    useArrowsStore.getState().startNodeEdit(arrow.id, 1, 'node');
    const snapA = findBestMagneticSnap(0.41, 1.38, 0.75)!;
    useArrowsStore
      .getState()
      .moveNodeOrHandle(
        arrow.id,
        1,
        'node',
        0.41,
        1.38,
        DEFAULT_BOUNDS,
        buildEndpointAttachment(snapA.target, snapA.anchor)
      );
    const snapB = findBestMagneticSnap(-0.62, -1.35, 0.75)!;
    useArrowsStore
      .getState()
      .moveNodeOrHandle(
        arrow.id,
        1,
        'node',
        -0.62,
        -1.35,
        DEFAULT_BOUNDS,
        buildEndpointAttachment(snapB.target, snapB.anchor)
      );
    useArrowsStore.getState().endNodeEdit();

    const updated = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    expect(updated.endConnection?.anchorId).toBe('boundary');
    expect(updated.nodes[1].x).toBeCloseTo(-0.62, 4);
    expect(updated.nodes[1].y).toBeCloseTo(-1.2, 4);

    // Resize note to large (3.2 x 3.2): boundary point scales proportionately on bottom edge
    useNotesStore.getState().updateNote('note-free', { noteSize: 'large' }, DEFAULT_BOUNDS);
    const afterResize = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    expect(afterResize.nodes[1].x).toBeCloseTo((-0.62 / 2.4) * 3.2, 3);
    expect(afterResize.nodes[1].y).toBeCloseTo(-1.6, 4);

    // Undo detaches/restores prior state cleanly before reload
    expect(useArrowsStore.getState().undo()).toBe(true);
    expect(useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!.endConnection).toBeNull();
    expect(useArrowsStore.getState().redo()).toBe(true);
    expect(
      useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!.endConnection?.anchorId
    ).toBe('boundary');

    // Reload preserves exact continuous boundary coordinates
    useArrowsStore.getState().hydrateFromStorage();
    const reloaded = useArrowsStore.getState().arrows.find((a) => a.id === arrow.id)!;
    expect(reloaded.endConnection?.anchorId).toBe('boundary');
    expect(reloaded.nodes[1].y).toBeCloseTo(-1.6, 4);
  });

  it('follows rounded corners, circles, ellipses, arbitrary rotations, and irregular shapes accurately', () => {
    useShapesStore.setState({
      shapes: [
        {
          id: 'rr-1',
          shapeType: 'builtin',
          builtInKind: 'rounded-rectangle',
          x: -5,
          y: 0,
          width: 4,
          height: 4,
          rotation: 0,
          fillColor: '#4F9D69',
          backgroundColor: null,
          strokeColor: '#F2F0E6',
          strokeWidth: 0.04,
          opacity: 1,
          strokeDash: 'solid',
          arrowheadScale: 1,
          curveAmount: 0,
          cornerRadiusRatio: 0.25, // r = 4 * 0.25 = 1.0 -> arc center at (1, 1) local
          lockAspect: false,
          locked: false,
          zIndex: 1,
          createdAt: 1,
        },
        {
          id: 'circle-1',
          shapeType: 'builtin',
          builtInKind: 'circle',
          x: 0,
          y: 0,
          width: 3,
          height: 3,
          rotation: 0,
          fillColor: '#4F9D69',
          backgroundColor: null,
          strokeColor: '#F2F0E6',
          strokeWidth: 0.04,
          opacity: 1,
          strokeDash: 'solid',
          arrowheadScale: 1,
          curveAmount: 0,
          cornerRadiusRatio: 0,
          lockAspect: true,
          locked: false,
          zIndex: 2,
          createdAt: 2,
        },
        {
          id: 'ellipse-rot',
          shapeType: 'builtin',
          builtInKind: 'ellipse',
          x: 5,
          y: 0,
          width: 4,
          height: 2,
          rotation: Math.PI / 6, // 30 degrees tilted ellipse
          fillColor: '#4F9D69',
          backgroundColor: null,
          strokeColor: '#F2F0E6',
          strokeWidth: 0.04,
          opacity: 1,
          strokeDash: 'solid',
          arrowheadScale: 1,
          curveAmount: 0,
          cornerRadiusRatio: 0,
          lockAspect: false,
          locked: false,
          zIndex: 3,
          createdAt: 3,
        },
        {
          id: 'diamond-1',
          shapeType: 'builtin',
          builtInKind: 'diamond',
          x: 0,
          y: -4,
          width: 3,
          height: 2,
          rotation: 0,
          fillColor: '#4F9D69',
          backgroundColor: null,
          strokeColor: '#F2F0E6',
          strokeWidth: 0.04,
          opacity: 1,
          strokeDash: 'solid',
          arrowheadScale: 1,
          curveAmount: 0,
          cornerRadiusRatio: 0,
          lockAspect: false,
          locked: false,
          zIndex: 4,
          createdAt: 4,
        },
      ],
    });

    // 1. Rounded rectangle corner: approaching sharp corner (-5 + 2.2, 2.2) MUST follow the r=1.0 corner arc!
    const rrSnap = findBestMagneticSnap(-5 + 2.2, 2.2, 0.75)!;
    expect(rrSnap.target.id).toBe('rr-1');
    // Exact arc point at 45deg from arc center (-4, 1) with radius 1.0 => (-4 + 0.7071, 1 + 0.7071)
    expect(rrSnap.anchor.x).toBeCloseTo(-4 + Math.SQRT1_2, 4);
    expect(rrSnap.anchor.y).toBeCloseTo(1 + Math.SQRT1_2, 4);
    expect(rrSnap.anchor.normalX).toBeCloseTo(Math.SQRT1_2, 3);
    expect(rrSnap.anchor.normalY).toBeCloseTo(Math.SQRT1_2, 3);

    // 2. Circle boundary at arbitrary angle 37 degrees (r = 1.5)
    const ang37 = (37 * Math.PI) / 180;
    const circleSnap = findBestMagneticSnap(
      Math.cos(ang37) * 1.9,
      Math.sin(ang37) * 1.9,
      0.75
    )!;
    expect(circleSnap.target.id).toBe('circle-1');
    expect(circleSnap.anchor.x).toBeCloseTo(Math.cos(ang37) * 1.5, 4);
    expect(circleSnap.anchor.y).toBeCloseTo(Math.sin(ang37) * 1.5, 4);

    // Connect arrow to Circle + Ellipse, then resize Circle & rotate Ellipse
    const conn = useArrowsStore.getState().createSimpleArrow(
      'straight',
      circleSnap.anchor,
      { x: 5, y: 1.5 },
      DEFAULT_BOUNDS,
      {
        routingMode: 'direct',
        startConnection: buildEndpointAttachment(circleSnap.target, circleSnap.anchor),
      }
    )!;
    const eSnap = findBestMagneticSnap(5, 1.5, 0.9)!;
    expect(eSnap.target.id).toBe('ellipse-rot');
    useArrowsStore.getState().connectArrowEndpoint(
      conn.id,
      'end',
      'shape',
      'ellipse-rot',
      'boundary',
      {
        localOffsetX: eSnap.anchor.localOffsetX,
        localOffsetY: eSnap.anchor.localOffsetY,
        boundaryT: eSnap.anchor.boundaryT,
      }
    );

    // Verify snapped point lies right on the tilted ellipse equation (rx=2, ry=1 in local coords)
    const afterEllipseConn = useArrowsStore.getState().arrows.find((a) => a.id === conn.id)!;
    const dx = afterEllipseConn.nodes[1].x - 5;
    const dy = afterEllipseConn.nodes[1].y;
    const rot = -Math.PI / 6;
    const lx = dx * Math.cos(rot) - dy * Math.sin(rot);
    const ly = dx * Math.sin(rot) + dy * Math.cos(rot);
    expect((lx * lx) / 4 + ly * ly).toBeCloseTo(1, 3);

    // Asymmetric circle resize (width 3 -> 4, height 3 -> 2 => effective circle r = 1.0): arrow stays on exact circle!
    useShapesStore.getState().resizeShapeTo('circle-1', 4, 2, DEFAULT_BOUNDS);
    const afterCircleResize = useArrowsStore.getState().arrows.find((a) => a.id === conn.id)!;
    const cShape = useShapesStore.getState().shapes.find((s) => s.id === 'circle-1')!;
    const distFromCircleCenter = Math.hypot(
      afterCircleResize.nodes[0].x - cShape.x,
      afterCircleResize.nodes[0].y - cShape.y
    );
    expect(distFromCircleCenter).toBeCloseTo(Math.min(cShape.width, cShape.height) / 2, 3);

    // 3. Irregular Diamond boundary: diagonal edge midpoint (-0.75, 0.5) local -> (0 - 0.75, -4 + 0.5) = (-0.75, -3.5)
    const diamondSnap = findBestMagneticSnap(-0.9, -3.3, 0.75)!;
    expect(diamondSnap.target.id).toBe('diamond-1');
    // Verify point lies directly on top-left diamond edge (x / -1.5 + y_local / 1.0 = 1)
    const dLocalY = diamondSnap.anchor.y - -4;
    expect(Math.abs(diamondSnap.anchor.x / 1.5) + Math.abs(dLocalY / 1.0)).toBeCloseTo(1, 4);
  });

  it('extracts custom SVG path boundaries accurately and resolves nearby multi-object tie-breaking cleanly', () => {
    // Diamond custom SVG inside 100x100 viewBox: top (50,0), right (100,50), bottom (50,100), left (0,50)
    useShapesStore.setState({
      customShapes: [
        {
          id: 'svg-diamond',
          name: 'Custom Diamond',
          format: 'svg',
          svgMarkup:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M 50 0 L 100 50 L 50 100 L 0 50 Z" /></svg>',
          viewBoxMinX: 0,
          viewBoxMinY: 0,
          viewBoxWidth: 100,
          viewBoxHeight: 100,
          aspect: 1,
          createdAt: 1,
        },
      ],
      shapes: [
        {
          id: 'custom-1',
          shapeType: 'custom',
          customShapeId: 'svg-diamond',
          x: -2,
          y: 0,
          width: 4,
          height: 4,
          rotation: 0,
          fillColor: '#C9A46A',
          backgroundColor: null,
          strokeColor: '#F2F0E6',
          strokeWidth: 0.04,
          opacity: 1,
          strokeDash: 'solid',
          arrowheadScale: 1,
          curveAmount: 0,
          cornerRadiusRatio: 0,
          lockAspect: true,
          locked: false,
          zIndex: 5,
          createdAt: 1,
        },
      ],
    });

    // Pointer near top-right diagonal edge at (-2 + 1.1, 1.1): sharp box corner would be (0, 2);
    // SVG diamond diagonal goes through (-2+1, 1) -> local (1, 1) lies right on x + y = 2!
    const svgSnap = findBestMagneticSnap(-0.9, 1.1, 0.75)!;
    expect(svgSnap.target.id).toBe('custom-1');
    const localX = svgSnap.anchor.x - -2;
    const localY = svgSnap.anchor.y - 0;
    expect(Math.abs(localX) + Math.abs(localY)).toBeCloseTo(2, 4);
    expect(svgSnap.anchor.normalX).toBeCloseTo(Math.SQRT1_2, 3);
    expect(svgSnap.anchor.normalY).toBeCloseTo(Math.SQRT1_2, 3);

    // Adjacent nearby objects tie-breaking & hysteresis stability
    const leftBox: ConnectorTargetBounds = {
      id: 'adj-left',
      kind: 'note',
      label: 'Left',
      x: -1.5,
      y: 0,
      width: 2,
      height: 2,
      rotation: 0,
      zIndex: 2,
    };
    const rightBox: ConnectorTargetBounds = {
      id: 'adj-right',
      kind: 'note',
      label: 'Right',
      x: 1.5,
      y: 0,
      width: 2,
      height: 2,
      rotation: 0,
      zIndex: 3,
    };

    // Clearly closer to Left edge (-0.5 vs +0.5): snaps to adj-left
    const snapL = findBestMagneticSnap(-0.2, 0, 0.75, { targets: [leftBox, rightBox] })!;
    expect(snapL.target.id).toBe('adj-left');

    // Near equidistant seam (x = 0.02) while adj-left is active -> hysteresis keeps adj-left cleanly without flickering
    const snapSeam = findBestMagneticSnap(0.02, 0, 0.75, {
      activeTargetId: 'adj-left',
      targets: [leftBox, rightBox],
    })!;
    expect(snapSeam.target.id).toBe('adj-left');

    // Moving clearly toward adj-right switches deterministically to adj-right
    const snapR = findBestMagneticSnap(0.25, 0, 0.75, {
      activeTargetId: 'adj-left',
      targets: [leftBox, rightBox],
    })!;
    expect(snapR.target.id).toBe('adj-right');
  });
});
