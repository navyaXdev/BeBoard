import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BOUNDS } from '../types/board';
import {
  ARROWHEAD_STYLES,
  ARROW_CREATION_MODES,
  ARROWS_STORAGE_KEY,
} from '../types/arrow';
import { NEW_NOTE_FORMAT, type StickyNote } from '../types/note';
import {
  buildArrowMeshData,
  computeArrowHandleScaleForDistance,
  computeArrowheadMetrics,
  trimPolylineEndsForHeads,
} from '../utils/arrowGeometry';
import {
  evaluateSegmentPointAndTangent,
  findClosestPointOnArrow,
} from '../utils/arrowPath';
import {
  LAYER_Z_MIN,
  LAYER_Z_SPAN,
  ROPE_BASE_RENDER_ORDER,
  layerSlot,
} from '../utils/layerOrder';
import { buildLayersPanelRows } from '../utils/layersPanelModel';
import { resetZOrderWatermarkForTests } from '../utils/zOrder';
import { useArrowsStore } from './useArrowsStore';
import { useBoardStore } from './useBoardStore';
import { useLayerHistoryStore } from './useLayerHistoryStore';
import { useNotesStore } from './useNotesStore';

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

describe('BeBoard Dedicated Advanced Arrow System', () => {
  beforeEach(() => {
    installMockStorage();
    resetZOrderWatermarkForTests();
    useBoardStore.setState({ bounds: { ...DEFAULT_BOUNDS }, past: [], future: [] });
    useNotesStore.setState({ notes: [], selectedNoteId: null });
    useLayerHistoryStore.setState({ past: [], future: [], hoveredLayerItem: null });
    useArrowsStore.setState({
      arrows: [],
      past: [],
      future: [],
      metadataParsedOk: true,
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

  it('supports all 7 arrow creation modes and generates valid straight, curved, and elbow geometries', () => {
    expect(ARROW_CREATION_MODES.map((m) => m.mode)).toEqual([
      'straight',
      'double',
      'curved',
      'multi-point',
      'elbow',
      'branch',
      'freeform',
    ]);

    const a1 = useArrowsStore
      .getState()
      .createSimpleArrow('straight', { x: -4, y: 0 }, { x: 0, y: 0 }, DEFAULT_BOUNDS)!;
    const a2 = useArrowsStore
      .getState()
      .createSimpleArrow('double', { x: -3, y: 2 }, { x: 1, y: 2 }, DEFAULT_BOUNDS)!;
    const a3 = useArrowsStore
      .getState()
      .createSimpleArrow('curved', { x: -2, y: -2 }, { x: 2, y: -1 }, DEFAULT_BOUNDS)!;
    const a4 = useArrowsStore.getState().createArrowFromPoints({
      mode: 'multi-point',
      nodes: [
        { id: 'mp1', x: -5, y: -3 },
        { id: 'mp2', x: -3, y: -1 },
        { id: 'mp3', x: -1, y: -2 },
      ],
      bounds: DEFAULT_BOUNDS,
    })!;
    const a5 = useArrowsStore
      .getState()
      .createSimpleArrow('elbow', { x: 1, y: -3 }, { x: 4, y: 1 }, DEFAULT_BOUNDS)!;
    const a6 = useArrowsStore.getState().createFreeformArrow(
      [
        { x: -6, y: 2 },
        { x: -5, y: 2.8 },
        { x: -4, y: 2.1 },
        { x: -3, y: 3.0 },
        { x: -2, y: 2.5 },
      ],
      DEFAULT_BOUNDS
    )!;
    const a7 = useArrowsStore
      .getState()
      .createBranchArrow(a1.id, { x: -2, y: 0 }, { x: -2, y: 2 }, DEFAULT_BOUNDS)!;

    expect(a1.startHead).toBe('none');
    expect(a1.endHead).toBe('triangle');
    expect(a2.startHead).toBe('triangle');
    expect(a2.endHead).toBe('triangle');
    expect(a3.segments[0].kind).toBe('curved');
    expect(a4.nodes).toHaveLength(3);
    expect(a5.segments[0].kind).toBe('elbow');
    expect(a6.segments.every((s) => s.kind === 'curved')).toBe(true);
    expect(a7.attachment?.parentArrowId).toBe(a1.id);

    for (const ar of [a1, a2, a3, a4, a5, a6, a7]) {
      const built = buildArrowMeshData(ar);
      expect(built.shaftGeom).not.toBeNull();
      expect(built.hitGeom).not.toBeNull();
      expect(built.headFillGeom).not.toBeNull();
      built.shaftGeom?.dispose();
      built.headFillGeom?.dispose();
      built.headStrokeGeom?.dispose();
      built.highlightGeom?.dispose();
      built.hitGeom?.dispose();
    }
  });

  it('inserts points preserving Bezier curves, moves nodes/handles, converts segments, reverses direction, and removes points cleanly', () => {
    const curved = useArrowsStore
      .getState()
      .createSimpleArrow('curved', { x: -4, y: 0 }, { x: 4, y: 0 }, DEFAULT_BOUNDS)!;

    // Sample midpoint BEFORE insertion so we verify De Casteljau preserves exact curve point
    const beforeMid = evaluateSegmentPointAndTangent(
      curved.nodes,
      curved.segments,
      0,
      0.5
    ).point;

    const insertedId = useArrowsStore.getState().insertPointAt(curved.id, 0, 0.5);
    expect(insertedId).toBeTruthy();

    let cur = useArrowsStore.getState().arrows.find((a) => a.id === curved.id)!;
    expect(cur.nodes).toHaveLength(3);
    expect(cur.segments).toHaveLength(2);
    expect(cur.nodes[1].x).toBeCloseTo(beforeMid.x, 4);
    expect(cur.nodes[1].y).toBeCloseTo(beforeMid.y, 4);

    // Move middle point & Bezier handle
    useArrowsStore.getState().startNodeEdit(curved.id, 1, 'node');
    useArrowsStore.getState().moveNodeOrHandle(curved.id, 1, 'node', 0.5, 2.2, DEFAULT_BOUNDS);
    useArrowsStore.getState().endNodeEdit();

    useArrowsStore.getState().startNodeEdit(curved.id, 0, 'handleOut');
    useArrowsStore.getState().moveNodeOrHandle(curved.id, 0, 'handleOut', -2.5, 3.0, DEFAULT_BOUNDS);
    useArrowsStore.getState().endNodeEdit();

    cur = useArrowsStore.getState().arrows.find((a) => a.id === curved.id)!;
    expect(cur.nodes[1].x).toBeCloseTo(0.5, 4);
    expect(cur.nodes[1].y).toBeCloseTo(2.2, 4);
    expect(cur.nodes[0].handleOut!.dy).toBeCloseTo(3.0, 4);

    // Append point & convert segment kind -> elbow
    const appendedId = useArrowsStore
      .getState()
      .appendPointToArrow(curved.id, 5.5, -1.5, DEFAULT_BOUNDS, 'elbow');
    expect(appendedId).toBeTruthy();
    cur = useArrowsStore.getState().arrows.find((a) => a.id === curved.id)!;
    expect(cur.nodes).toHaveLength(4);
    expect(cur.segments[2].kind).toBe('elbow');

    // Convert segment 0 to straight and verify reverse swaps start/end heads and reverses nodes
    useArrowsStore.getState().updateArrowStyle(curved.id, {
      startHead: 'circle',
      endHead: 'stealth',
    });
    expect(useArrowsStore.getState().convertSegmentKind(curved.id, 0, 'straight')).toBe(true);
    const oldStart = useArrowsStore.getState().arrows[0].nodes[0];
    expect(useArrowsStore.getState().reverseDirection(curved.id)).toBe(true);

    cur = useArrowsStore.getState().arrows.find((a) => a.id === curved.id)!;
    expect(cur.startHead).toBe('stealth');
    expect(cur.endHead).toBe('circle');
    expect(cur.nodes[cur.nodes.length - 1].x).toBeCloseTo(oldStart.x, 4);

    // Delete point safely down to minimum 2
    expect(useArrowsStore.getState().removePoint(curved.id, 1)).toBe(true);
    expect(useArrowsStore.getState().removePoint(curved.id, 1)).toBe(true);
    expect(useArrowsStore.getState().removePoint(curved.id, 1)).toBe(false);
    expect(useArrowsStore.getState().arrows[0].nodes).toHaveLength(2);
  });

  it('maintains explicit parent-branch attachment across whole moves, curve edits, point inserts/deletes, reverse, and supports multiple styled branches', () => {
    const parent = useArrowsStore
      .getState()
      .createSimpleArrow('curved', { x: -4, y: 0 }, { x: 4, y: 0 }, DEFAULT_BOUNDS)!;

    // Evaluate true curved mid-point & create two branches along the curved parent
    const midPt = evaluateSegmentPointAndTangent(parent.nodes, parent.segments, 0, 0.35).point;
    const endNearPt = evaluateSegmentPointAndTangent(parent.nodes, parent.segments, 0, 0.75).point;

    const branchA = useArrowsStore
      .getState()
      .createBranchArrow(parent.id, midPt, { x: -1, y: 3 }, DEFAULT_BOUNDS)!;
    const branchB = useArrowsStore
      .getState()
      .createBranchArrow(parent.id, endNearPt, { x: 3, y: -2.5 }, DEFAULT_BOUNDS)!;

    expect(branchA.attachment?.parentArrowId).toBe(parent.id);
    expect(branchB.attachment?.parentArrowId).toBe(parent.id);
    expect(branchA.nodes[0].x).toBeCloseTo(midPt.x, 3);
    expect(branchA.nodes[0].y).toBeCloseTo(midPt.y, 3);

    // Independent branch styling & arrowheads
    useArrowsStore.getState().updateArrowStyle(branchA.id, {
      color: '#B3261E',
      endHead: 'diamond',
      dashStyle: 'dashed',
    });
    useArrowsStore.getState().updateArrowStyle(branchB.id, {
      color: '#4F9D69',
      endHead: 'open',
      strokeWidth: 0.14,
    });

    // Moving the main arrow rigidly updates child roots onto moved parent curve automatically
    useArrowsStore.getState().startArrowDrag(parent.id);
    useArrowsStore.getState().moveArrowBy(parent.id, 1.5, -1.0, DEFAULT_BOUNDS);
    useArrowsStore.getState().endArrowDrag();

    const movedParent = useArrowsStore.getState().arrows.find((a) => a.id === parent.id)!;
    const movedBranchA = useArrowsStore.getState().arrows.find((a) => a.id === branchA.id)!;
    const expectedAfterMove = evaluateSegmentPointAndTangent(
      movedParent.nodes,
      movedParent.segments,
      movedBranchA.attachment!.segmentIndex,
      movedBranchA.attachment!.t
    ).point;
    expect(movedBranchA.nodes[0].x).toBeCloseTo(expectedAfterMove.x, 3);
    expect(movedBranchA.nodes[0].y).toBeCloseTo(expectedAfterMove.y, 3);
    // Child tip stayed pointing to its target, and independent styling stayed intact
    expect(movedBranchA.nodes[1].x).toBeCloseTo(-1, 3);
    expect(movedBranchA.color).toBe('#B3261E');

    // Inserting a point on parent remaps child attachment parameters without detaching
    useArrowsStore.getState().insertPointAt(parent.id, 0, 0.5);
    const afterInsertParent = useArrowsStore.getState().arrows.find((a) => a.id === parent.id)!;
    const afterInsertA = useArrowsStore.getState().arrows.find((a) => a.id === branchA.id)!;
    const afterInsertB = useArrowsStore.getState().arrows.find((a) => a.id === branchB.id)!;
    expect(afterInsertA.attachment!.segmentIndex).toBe(0);
    expect(afterInsertB.attachment!.segmentIndex).toBe(1);
    const checkPosB = evaluateSegmentPointAndTangent(
      afterInsertParent.nodes,
      afterInsertParent.segments,
      afterInsertB.attachment!.segmentIndex,
      afterInsertB.attachment!.t
    ).point;
    expect(afterInsertB.nodes[0].x).toBeCloseTo(checkPosB.x, 3);
    expect(afterInsertB.nodes[0].y).toBeCloseTo(checkPosB.y, 3);

    // Reversing parent direction preserves attached spot cleanly
    useArrowsStore.getState().reverseDirection(parent.id);
    const revParent = useArrowsStore.getState().arrows.find((a) => a.id === parent.id)!;
    const revBranchA = useArrowsStore.getState().arrows.find((a) => a.id === branchA.id)!;
    const checkRevA = evaluateSegmentPointAndTangent(
      revParent.nodes,
      revParent.segments,
      revBranchA.attachment!.segmentIndex,
      revBranchA.attachment!.t
    ).point;
    expect(revBranchA.nodes[0].x).toBeCloseTo(checkRevA.x, 3);
    expect(revBranchA.nodes[0].y).toBeCloseTo(checkRevA.y, 3);

    // Deleting parent detaches branches safely, and undo restores parent + explicit attachment
    expect(useArrowsStore.getState().deleteArrow(parent.id)).toBe(true);
    expect(useArrowsStore.getState().arrows.find((a) => a.id === branchA.id)!.attachment).toBeNull();
    expect(useArrowsStore.getState().undo()).toBe(true);
    expect(useArrowsStore.getState().arrows.find((a) => a.id === branchA.id)!.attachment?.parentArrowId).toBe(parent.id);
  });

  it('builds all 7 arrowhead styles, hit-tests curves accurately, moves parent+branches together in Layers Panel, and persists cleanly across reload', () => {
    const storage = installMockStorage();

    // Test all 7 arrowhead styles compile into valid geometries cleanly
    for (const spec of ARROWHEAD_STYLES) {
      const ar = useArrowsStore.getState().createArrowFromPoints({
        mode: 'multi-point',
        nodes: [
          { id: `${spec.style}-0`, x: -2, y: 0 },
          { id: `${spec.style}-1`, x: 0, y: 1.5 },
          { id: `${spec.style}-2`, x: 2, y: 0 },
        ],
        startHead: spec.style,
        endHead: spec.style,
        intermediateHead: spec.style,
        arrowheadSize: 1.4,
        dashStyle: 'dotted',
        lineCap: 'square',
        lineJoin: 'bevel',
        bounds: DEFAULT_BOUNDS,
      })!;
      const built = buildArrowMeshData(ar);
      if (spec.style === 'open') {
        expect(built.headStrokeGeom).not.toBeNull();
      } else if (spec.style !== 'none') {
        expect(built.headFillGeom).not.toBeNull();
      }
      built.shaftGeom?.dispose();
      built.headFillGeom?.dispose();
      built.headStrokeGeom?.dispose();
      built.highlightGeom?.dispose();
      built.hitGeom?.dispose();
    }

    // Clear and test curved hit-testing, cohesive parent+branch layer ordering, and persistence
    useArrowsStore.setState({ arrows: [], past: [], future: [], selectedArrowId: null });

    const note: StickyNote = {
      id: 'n1',
      text: 'Evidence',
      color: 'yellow',
      x: 0,
      y: 0,
      rotation: 0,
      zIndex: 1,
      createdAt: 10,
      ...NEW_NOTE_FORMAT,
      runs: [],
      blocks: [{ type: 'text', checked: false }],
    };
    useNotesStore.setState({ notes: [note] });

    const mainArrow = useArrowsStore
      .getState()
      .createSimpleArrow('curved', { x: -4, y: -1 }, { x: 4, y: -1 }, DEFAULT_BOUNDS)!;
    const onCurve = evaluateSegmentPointAndTangent(
      mainArrow.nodes,
      mainArrow.segments,
      0,
      0.4
    ).point;
    const hit = findClosestPointOnArrow(mainArrow, onCurve.x, onCurve.y + 0.04, 0.25);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeLessThan(0.05);

    const branch = useArrowsStore
      .getState()
      .createBranchArrow(mainArrow.id, onCurve, { x: 0, y: 2.5 }, DEFAULT_BOUNDS)!;

    // Move parent arrow behind note: branch MUST travel with parent cleanly
    useArrowsStore.getState().selectArrow(mainArrow.id);
    expect(useLayerHistoryStore.getState().reorderSelected('back')).toBe(true);

    const rowsBack = buildLayersPanelRows({
      notes: useNotesStore.getState().notes,
      photos: [],
      docs: [],
      docFiles: [],
      textBoxes: [],
      arrows: useArrowsStore.getState().arrows,
    });
    expect(rowsBack.map((r) => `${r.kind}:${r.id}`)).toEqual([
      'note:n1',
      `arrow:${branch.id}`,
      `arrow:${mainArrow.id}`,
    ]);

    expect(useLayerHistoryStore.getState().undo()).toBe(true);
    const rowsUndo = buildLayersPanelRows({
      notes: useNotesStore.getState().notes,
      photos: [],
      docs: [],
      docFiles: [],
      textBoxes: [],
      arrows: useArrowsStore.getState().arrows,
    });
    expect(rowsUndo[0].kind).toBe('arrow');

    // Reload from localStorage preserves exact path geometry and branch relationships
    expect(storage.get(ARROWS_STORAGE_KEY)).toBeTruthy();
    useArrowsStore.setState({ arrows: [] });
    useArrowsStore.getState().hydrateFromStorage();

    const reloaded = useArrowsStore.getState().arrows;
    expect(reloaded).toHaveLength(2);
    const reloadedMain = reloaded.find((a) => a.id === mainArrow.id)!;
    const reloadedBranch = reloaded.find((a) => a.id === branch.id)!;
    expect(reloadedMain.segments[0].kind).toBe('curved');
    expect(reloadedBranch.attachment?.parentArrowId).toBe(mainArrow.id);
  });

  it('guarantees +Z CCW front-face winding on all arrow triangles, tight arrowhead-to-shaft connection, collapsed Bezier tangent accuracy, zoom scale, and bounded layer depth', () => {
    const assertTrianglesFacePlusZ = (geom: { getAttribute: (name: string) => unknown } | null) => {
      if (!geom) return;
      const posAttr = geom.getAttribute('position') as {
        count: number;
        getX: (i: number) => number;
        getY: (i: number) => number;
      };
      expect(posAttr.count % 3).toBe(0);
      for (let i = 0; i < posAttr.count; i += 3) {
        const ax = posAttr.getX(i);
        const ay = posAttr.getY(i);
        const bx = posAttr.getX(i + 1);
        const by = posAttr.getY(i + 1);
        const cx = posAttr.getX(i + 2);
        const cy = posAttr.getY(i + 2);
        const crossZ = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        expect(crossZ).toBeGreaterThanOrEqual(0);
      }
    };

    const shapesToVerify = [
      useArrowsStore.getState().createSimpleArrow('straight', { x: -4, y: 1 }, { x: 3, y: -2 }, DEFAULT_BOUNDS)!,
      useArrowsStore.getState().createSimpleArrow('double', { x: -0.25, y: 0 }, { x: 0.25, y: 0 }, DEFAULT_BOUNDS)!, // short 0.5u double arrow
      useArrowsStore.getState().createSimpleArrow('curved', { x: -3, y: -2 }, { x: 3, y: 2 }, DEFAULT_BOUNDS)!,
      useArrowsStore.getState().createSimpleArrow('elbow', { x: -2, y: 2 }, { x: 4, y: -1 }, DEFAULT_BOUNDS)!,
    ];

    for (const ar of shapesToVerify) {
      for (const dash of ['solid', 'dashed', 'dotted'] as const) {
        for (const head of ['triangle', 'open', 'stealth', 'diamond', 'circle', 'bar'] as const) {
          const built = buildArrowMeshData({
            ...ar,
            dashStyle: dash,
            startHead: ar.mode === 'double' ? head : 'none',
            endHead: head,
            intermediateHead: 'triangle',
            lineCap: 'square',
            lineJoin: 'miter',
          });
          // A short 0.5u double arrow with filled heads (2 * 0.33u = 0.66u > 0.50u) has its
          // entire shaft covered by single-coverage head masking (zero hidden double-blend).
          const headLen = Math.max(0.18, ar.strokeWidth * 4.2 * ar.arrowheadSize);
          const span = Math.hypot(
            ar.nodes[ar.nodes.length - 1].x - ar.nodes[0].x,
            ar.nodes[ar.nodes.length - 1].y - ar.nodes[0].y
          );
          const coveredByDoubleHeads =
            ar.mode === 'double' &&
            (head === 'triangle' || head === 'stealth' || head === 'diamond') &&
            span < headLen * 2;
          if (!coveredByDoubleHeads) {
            expect(built.shaftGeom).not.toBeNull();
          } else {
            expect(built.headFillGeom || built.headStrokeGeom).not.toBeNull();
          }
          assertTrianglesFacePlusZ(built.shaftGeom);
          assertTrianglesFacePlusZ(built.headFillGeom);
          assertTrianglesFacePlusZ(built.headStrokeGeom);
          assertTrianglesFacePlusZ(built.highlightGeom);
          assertTrianglesFacePlusZ(built.hitGeom);
          built.shaftGeom?.dispose();
          built.headFillGeom?.dispose();
          built.headStrokeGeom?.dispose();
          built.highlightGeom?.dispose();
          built.hitGeom?.dispose();
        }
      }
    }

    // Trimmed polyline retains connecting shaft and keeps trimmed end strictly inside arrowhead overlap
    const metrics = computeArrowheadMetrics('triangle', 0.08, 1.2);
    const trimmed = trimPolylineEndsForHeads(
      [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
      ],
      0,
      metrics.shaftTrim
    );
    expect(trimmed[1].x).toBeGreaterThan(2 - metrics.headLen);
    expect(trimmed[1].x).toBeLessThan(2);

    // Collapsed Bezier endpoint handle falls back to smooth curve limit tangent instead of linear chord
    const collapsedCurved = [
      { id: 'c0', x: 0, y: 0, handleIn: null, handleOut: { dx: 0, dy: 3 } },
      { id: 'c1', x: 4, y: 0, handleIn: { dx: 0, dy: 0 }, handleOut: null },
    ];
    const endEval = evaluateSegmentPointAndTangent(
      collapsedCurved,
      [{ id: 's0', kind: 'curved' }],
      0,
      1
    );
    expect(endEval.tangent.y).toBeLessThan(-0.3);

    // Zoom-dependent handle scale stays bounded & monotonic, and layer z/renderOrder respect rope band
    expect(computeArrowHandleScaleForDistance(4)).toBeCloseTo(0.68, 2);
    expect(computeArrowHandleScaleForDistance(17.5)).toBeCloseTo(1.0, 2);
    expect(computeArrowHandleScaleForDistance(60)).toBeCloseTo(2.2, 2);

    const slot0 = layerSlot(0, 'arrow', 20);
    const slotTop = layerSlot(19, 'arrow', 20);
    expect(slot0.z).toBeGreaterThanOrEqual(LAYER_Z_MIN);
    expect(slotTop.z).toBeLessThanOrEqual(LAYER_Z_MIN + LAYER_Z_SPAN + 1e-6);
    expect(slotTop.baseRenderOrder).toBeLessThan(ROPE_BASE_RENDER_ORDER);
  });
});
