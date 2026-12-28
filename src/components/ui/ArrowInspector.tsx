import { useMemo } from 'react';
import {
  ArrowLeftRight,
  Copy,
  GitBranch,
  Lock,
  Magnet,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Spline,
  Trash2,
  Undo2,
  Unlock,
  Unlink,
  X,
} from 'lucide-react';
import { useArrowsStore } from '../../store/useArrowsStore';
import { deleteBoardSelection } from '../../utils/groupOperations';
import { useBoardStore } from '../../store/useBoardStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useShapesStore } from '../../store/useShapesStore';
import { useTextBoxesStore } from '../../store/useTextBoxesStore';
import { useViewerStore } from '../../store/useViewerStore';
import {
  ARROWHEAD_STYLES,
  type ArrowDashStyle,
  type ArrowLineCap,
  type ArrowLineJoin,
  type ArrowSegmentKind,
  type ArrowheadStyle,
  MAX_ARROWHEAD_SIZE,
  MAX_ARROW_STROKE_WIDTH,
  MIN_ARROWHEAD_SIZE,
  MIN_ARROW_STROKE_WIDTH,
} from '../../types/arrow';
import {
  CONNECTOR_ANCHOR_SPECS,
  MAX_CONNECTOR_SNAP_RADIUS,
  MIN_CONNECTOR_SNAP_RADIUS,
  type ArrowRoutingMode,
  type ConnectorAnchorId,
  type ConnectorTargetKind,
} from '../../types/connector';
import { getArrowBoundingBox } from '../../utils/arrowPath';
import { listAllConnectorTargets } from '../../utils/connectorAnchors';
import { ensureDefaultConnectorAdaptersRegistered } from '../../utils/connectorAdapters';
import { LayerOrderButtons } from './LayerOrderButtons';
import { ShapeColorControl } from './ShapeColorControl';

export function ArrowInspector() {
  const isViewerOpen = useViewerStore((s) => s.activeViewer !== null);
  const arrows = useArrowsStore((s) => s.arrows);
  const selectedArrowId = useArrowsStore((s) => s.selectedArrowId);
  const selectedNodeIndex = useArrowsStore((s) => s.selectedNodeIndex);
  const interactionMode = useArrowsStore((s) => s.interactionMode);
  const canUndo = useArrowsStore((s) => s.past.length > 0);
  const canRedo = useArrowsStore((s) => s.future.length > 0);
  const statusMessage = useArrowsStore((s) => s.statusMessage);
  const snapEnabled = useArrowsStore((s) => s.snapEnabled);
  const snapRadius = useArrowsStore((s) => s.snapRadius);

  const setInteractionMode = useArrowsStore((s) => s.setInteractionMode);
  const setSnapEnabled = useArrowsStore((s) => s.setSnapEnabled);
  const setSnapRadius = useArrowsStore((s) => s.setSnapRadius);
  const setRoutingMode = useArrowsStore((s) => s.setRoutingMode);
  const connectArrowEndpoint = useArrowsStore((s) => s.connectArrowEndpoint);
  const detachArrowEndpoint = useArrowsStore((s) => s.detachArrowEndpoint);
  const convertSegmentKind = useArrowsStore((s) => s.convertSegmentKind);
  const convertAllSegmentsKind = useArrowsStore((s) => s.convertAllSegmentsKind);
  const appendPointToArrow = useArrowsStore((s) => s.appendPointToArrow);
  const removePoint = useArrowsStore((s) => s.removePoint);
  const reverseDirection = useArrowsStore((s) => s.reverseDirection);
  const moveNodeOrHandle = useArrowsStore((s) => s.moveNodeOrHandle);
  const startNodeEdit = useArrowsStore((s) => s.startNodeEdit);
  const endNodeEdit = useArrowsStore((s) => s.endNodeEdit);
  const updateArrowStyle = useArrowsStore((s) => s.updateArrowStyle);
  const toggleArrowLock = useArrowsStore((s) => s.toggleArrowLock);
  const duplicateArrow = useArrowsStore((s) => s.duplicateArrow);
  const clearArrowSelection = useArrowsStore((s) => s.clearArrowSelection);
  const undo = useArrowsStore((s) => s.undo);
  const redo = useArrowsStore((s) => s.redo);
  const bounds = useBoardStore((s) => s.bounds);

  // Subscribe to board objects so connector target pickers stay up-to-date reactively
  const notes = useNotesStore((s) => s.notes);
  const photos = usePhotosStore((s) => s.photos);
  const pinnedDocs = useDocumentsStore((s) => s.pinnedDocs);
  const textBoxes = useTextBoxesStore((s) => s.textBoxes);
  const shapes = useShapesStore((s) => s.shapes);

  const availableTargets = useMemo(() => {
    void notes;
    void photos;
    void pinnedDocs;
    void textBoxes;
    void shapes;
    ensureDefaultConnectorAdaptersRegistered();
    return listAllConnectorTargets();
  }, [notes, photos, pinnedDocs, textBoxes, shapes]);

  const arrow = selectedArrowId
    ? arrows.find((a) => a.id === selectedArrowId) ?? null
    : null;

  if (!arrow || isViewerOpen) return null;

  const isBranch = Boolean(arrow.attachment);
  const childBranchesCount = arrows.filter(
    (a) => a.attachment?.parentArrowId === arrow.id
  ).length;
  const activeSegIdx = Math.max(
    0,
    Math.min(
      arrow.segments.length - 1,
      selectedNodeIndex !== null ? Math.min(selectedNodeIndex, arrow.segments.length - 1) : 0
    )
  );
  const activeSegKind: ArrowSegmentKind =
    arrow.segments[activeSegIdx]?.kind ?? 'straight';
  const allKindsSame = arrow.segments.every((s) => s.kind === activeSegKind);
  const opacityPct = Math.round(arrow.opacity * 100);
  const bb = getArrowBoundingBox(arrow);

  const activeNodeIdx =
    selectedNodeIndex !== null && selectedNodeIndex < arrow.nodes.length
      ? selectedNodeIndex
      : arrow.nodes.length - 1;
  const activeNode = arrow.nodes[activeNodeIdx];
  const isNodeAttachedRoot = Boolean(arrow.attachment && activeNodeIdx === 0);

  const modeBadgeLabel =
    arrow.mode === 'double'
      ? 'Double Arrow'
      : arrow.mode === 'curved'
        ? 'Curved Arrow'
        : arrow.mode === 'multi-point'
          ? 'Multi-Point Arrow'
          : arrow.mode === 'elbow'
            ? 'Elbow Arrow'
            : arrow.mode === 'freeform'
              ? 'Freeform Path'
              : arrow.mode === 'branch' || isBranch
                ? 'Branch Arrow'
                : 'Straight Arrow';

  const hasModeHintPill =
    interactionMode === 'create' ||
    interactionMode === 'add-branch' ||
    interactionMode === 'add-point' ||
    interactionMode === 'delete-point';

  return (
    <aside
      aria-label="Arrow properties inspector"
      className={`fixed left-3 top-[104px] sm:left-4 sm:top-[108px] z-30 flex w-[min(21rem,calc(100vw-24px))] flex-col ${
        hasModeHintPill
          ? 'max-h-[calc(100dvh-268px)] min-[1040px]:max-h-[calc(100dvh-248px)]'
          : 'max-h-[calc(100dvh-232px)] min-[1040px]:max-h-[calc(100dvh-212px)]'
      }`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="hud-paper-sheet hud-paper-curl flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[4px] p-3">
        <span
          aria-hidden="true"
          className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
        />

        {/* Pinned Header: full title row + grouped action row (matches ShapeInspector) */}
        <div className="relative z-10 flex shrink-0 flex-col gap-2 border-b border-[var(--hud-paper-border)]/55 pb-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="break-words font-hud-heading text-sm leading-tight text-[var(--hud-ink)]">
                {modeBadgeLabel}
              </h2>
              <p className="mt-0.5 font-hud-data text-[11px] font-bold text-[var(--hud-ink-soft)]">
                {arrow.locked
                  ? 'Locked'
                  : `${arrow.nodes.length} pts${childBranchesCount > 0 ? ` · ${childBranchesCount} branch${childBranchesCount > 1 ? 'es' : ''}` : ''}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => clearArrowSelection()}
              title="Deselect arrow (Esc)"
              aria-label="Close arrow properties"
              className="hud-key flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5" role="group" aria-label="Arrow actions">
            <div className="flex flex-1 items-center gap-1">
              <button
                type="button"
                disabled={!canUndo}
                onClick={() => undo()}
                title="Undo Arrow Change"
                aria-label="Undo arrow change"
                className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px]"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={() => redo()}
                title="Redo Arrow Change"
                aria-label="Redo arrow change"
                className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px]"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <span aria-hidden="true" className="h-5 w-[1px] bg-[var(--hud-paper-stitch)]/60" />

            <div className="flex flex-[1.5] items-center gap-1">
              <button
                type="button"
                onClick={() => toggleArrowLock(arrow.id)}
                aria-pressed={arrow.locked}
                title={arrow.locked ? 'Unlock arrow' : 'Lock arrow'}
                aria-label={arrow.locked ? 'Unlock arrow' : 'Lock arrow'}
                className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px]"
              >
                {arrow.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => duplicateArrow(arrow.id, bounds)}
                title="Duplicate arrow"
                aria-label="Duplicate arrow"
                className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={arrow.locked}
                onClick={() => deleteBoardSelection([{ kind: 'arrow', id: arrow.id }])}
                title={arrow.locked ? 'Unlock before deleting' : 'Delete arrow (Delete)'}
                aria-label="Delete arrow"
                className="hud-key flex h-7 flex-1 items-center justify-center rounded-[2px] border-[var(--hud-red)]/60 text-[var(--hud-red)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Inspector Body */}
        <div className="hud-thin-scroll relative z-10 mt-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden overscroll-contain pb-1 pr-1 font-hud-data text-xs text-[var(--hud-ink)]">
          {statusMessage && (
            <p className="rounded-[2px] border border-[var(--hud-red)] bg-[var(--hud-danger-bg)] px-2 py-1 text-[11px] font-bold text-[var(--hud-red-ink)]">
              {statusMessage}
            </p>
          )}

          {/* 0. MAGNETIC CONNECTORS SECTION */}
          <section
            aria-label="Magnetic connector controls"
            className="flex flex-col gap-2 border-b border-dashed border-[var(--hud-paper-border)]/50 pb-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-ink-soft)]">
                Magnetic Connectors
              </span>
              <button
                type="button"
                aria-pressed={snapEnabled}
                onClick={() => setSnapEnabled(!snapEnabled)}
                title="Toggle automatic magnetic snapping to object anchors"
                className="hud-key flex h-6 items-center gap-1 rounded-[2px] px-1.5 text-[10px] font-bold"
              >
                <Magnet className="h-3 w-3" />
                <span>Snap: {snapEnabled ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            <label className="flex flex-col gap-0.5 font-bold">
              <span>Snap Radius ({snapRadius.toFixed(2)}u)</span>
              <input
                type="range"
                min={MIN_CONNECTOR_SNAP_RADIUS}
                max={MAX_CONNECTOR_SNAP_RADIUS}
                step={0.05}
                value={snapRadius}
                onChange={(e) => setSnapRadius(Number(e.target.value))}
                className="accent-[#2B2118]"
              />
            </label>

            <div
              className={
                arrow.locked ? 'opacity-50 pointer-events-none flex flex-col gap-2' : 'flex flex-col gap-2'
              }
            >
              <div className="flex flex-col gap-1">
                <span className="font-bold">Routing Mode</span>
                <div className="grid grid-cols-4 gap-1">
                  {(['direct', 'elbow', 'curved', 'manual'] as ArrowRoutingMode[]).map(
                    (modeOption) => (
                      <button
                        key={modeOption}
                        type="button"
                        aria-pressed={arrow.routingMode === modeOption}
                        onClick={() => setRoutingMode(arrow.id, modeOption)}
                        className="hud-key h-6 rounded-[2px] px-1 text-[10px] font-bold capitalize"
                      >
                        {modeOption}
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Start Endpoint Connection */}
              <div className="flex flex-col gap-1 rounded-[2px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-key-bg)]/45 p-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold">Start Anchor</span>
                  {arrow.startConnection && !isBranch && (
                    <button
                      type="button"
                      onClick={() => detachArrowEndpoint(arrow.id, 'start')}
                      title="Detach start endpoint from object"
                      className="hud-key flex h-5 items-center gap-0.5 rounded-[2px] px-1.5 text-[10px] font-bold text-[var(--hud-red)]"
                    >
                      <Unlink className="h-2.5 w-2.5" />
                      <span>Detach</span>
                    </button>
                  )}
                </div>

                {isBranch && arrow.attachment ? (
                  <p className="text-[10px] font-bold text-[var(--hud-success-ink)]">
                    Branch Root: Attached to parent arrow (Seg #
                    {arrow.attachment.segmentIndex + 1},{' '}
                    {Math.round(arrow.attachment.t * 100)}%)
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-1">
                    <select
                      aria-label="Start target object"
                      value={
                        arrow.startConnection
                          ? `${arrow.startConnection.targetKind}::${arrow.startConnection.targetId}`
                          : ''
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          detachArrowEndpoint(arrow.id, 'start');
                          return;
                        }
                        const sepIdx = val.indexOf('::');
                        if (sepIdx === -1) return;
                        const kind = val.slice(0, sepIdx) as ConnectorTargetKind;
                        const targetId = val.slice(sepIdx + 2);
                        const anchorId: ConnectorAnchorId =
                          arrow.startConnection?.anchorId ?? 'boundary';
                        connectArrowEndpoint(
                          arrow.id,
                          'start',
                          kind,
                          targetId,
                          anchorId,
                          arrow.startConnection
                            ? {
                                localOffsetX: arrow.startConnection.localOffsetX,
                                localOffsetY: arrow.startConnection.localOffsetY,
                                boundaryT: arrow.startConnection.boundaryT ?? 0,
                              }
                            : { boundaryT: 0.75 }
                        );
                      }}
                      className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1 py-0.5 text-[11px] font-bold text-[var(--hud-ink)]"
                    >
                      <option value="">Free (Unattached)</option>
                      {availableTargets.map((t) => (
                        <option key={`st-${t.kind}-${t.id}`} value={`${t.kind}::${t.id}`}>
                          [{t.kind}] {t.label}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Start anchor point"
                      disabled={!arrow.startConnection}
                      value={arrow.startConnection?.anchorId ?? 'boundary'}
                      onChange={(e) => {
                        if (!arrow.startConnection) return;
                        const nextAnchor = e.target.value as ConnectorAnchorId;
                        connectArrowEndpoint(
                          arrow.id,
                          'start',
                          arrow.startConnection.targetKind,
                          arrow.startConnection.targetId,
                          nextAnchor,
                          nextAnchor === 'boundary'
                            ? {
                                localOffsetX: arrow.startConnection.localOffsetX,
                                localOffsetY: arrow.startConnection.localOffsetY,
                                boundaryT: arrow.startConnection.boundaryT ?? 0,
                              }
                            : undefined
                        );
                      }}
                      className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1 py-0.5 text-[11px] font-bold text-[var(--hud-ink)] disabled:opacity-50"
                    >
                      <option value="boundary">Boundary (Anywhere)</option>
                      {CONNECTOR_ANCHOR_SPECS.map((sp) => (
                        <option key={`sa-${sp.id}`} value={sp.id}>
                          {sp.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {arrow.startConnection && !isBranch && (
                  <label className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold text-[var(--hud-ink-soft)]">
                    <span>
                      Perimeter ({Math.round((arrow.startConnection.boundaryT ?? 0) * 100)}%)
                    </span>
                    <input
                      type="range"
                      aria-label="Start boundary perimeter position"
                      min={0}
                      max={99}
                      step={1}
                      value={Math.round((arrow.startConnection.boundaryT ?? 0) * 100)}
                      onChange={(e) => {
                        if (!arrow.startConnection) return;
                        connectArrowEndpoint(
                          arrow.id,
                          'start',
                          arrow.startConnection.targetKind,
                          arrow.startConnection.targetId,
                          'boundary',
                          { boundaryT: Number(e.target.value) / 100 }
                        );
                      }}
                      className="w-28 accent-[#2B2118]"
                    />
                  </label>
                )}
              </div>

              {/* End Endpoint Connection */}
              <div className="flex flex-col gap-1 rounded-[2px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-key-bg)]/45 p-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold">End Anchor</span>
                  {arrow.endConnection && (
                    <button
                      type="button"
                      onClick={() => detachArrowEndpoint(arrow.id, 'end')}
                      title="Detach end endpoint from object"
                      className="hud-key flex h-5 items-center gap-0.5 rounded-[2px] px-1.5 text-[10px] font-bold text-[var(--hud-red)]"
                    >
                      <Unlink className="h-2.5 w-2.5" />
                      <span>Detach</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1">
                  <select
                    aria-label="End target object"
                    value={
                      arrow.endConnection
                        ? `${arrow.endConnection.targetKind}::${arrow.endConnection.targetId}`
                        : ''
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) {
                        detachArrowEndpoint(arrow.id, 'end');
                        return;
                      }
                      const sepIdx = val.indexOf('::');
                      if (sepIdx === -1) return;
                      const kind = val.slice(0, sepIdx) as ConnectorTargetKind;
                      const targetId = val.slice(sepIdx + 2);
                      const anchorId: ConnectorAnchorId =
                        arrow.endConnection?.anchorId ?? 'boundary';
                      connectArrowEndpoint(
                        arrow.id,
                        'end',
                        kind,
                        targetId,
                        anchorId,
                        arrow.endConnection
                          ? {
                              localOffsetX: arrow.endConnection.localOffsetX,
                              localOffsetY: arrow.endConnection.localOffsetY,
                              boundaryT: arrow.endConnection.boundaryT ?? 0,
                            }
                          : { boundaryT: 0.25 }
                      );
                    }}
                    className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1 py-0.5 text-[11px] font-bold text-[var(--hud-ink)]"
                  >
                    <option value="">Free (Unattached)</option>
                    {availableTargets.map((t) => (
                      <option key={`et-${t.kind}-${t.id}`} value={`${t.kind}::${t.id}`}>
                        [{t.kind}] {t.label}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="End anchor point"
                    disabled={!arrow.endConnection}
                    value={arrow.endConnection?.anchorId ?? 'boundary'}
                    onChange={(e) => {
                      if (!arrow.endConnection) return;
                      const nextAnchor = e.target.value as ConnectorAnchorId;
                      connectArrowEndpoint(
                        arrow.id,
                        'end',
                        arrow.endConnection.targetKind,
                        arrow.endConnection.targetId,
                        nextAnchor,
                        nextAnchor === 'boundary'
                          ? {
                              localOffsetX: arrow.endConnection.localOffsetX,
                              localOffsetY: arrow.endConnection.localOffsetY,
                              boundaryT: arrow.endConnection.boundaryT ?? 0,
                            }
                          : undefined
                      );
                    }}
                    className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1 py-0.5 text-[11px] font-bold text-[var(--hud-ink)] disabled:opacity-50"
                  >
                    <option value="boundary">Boundary (Anywhere)</option>
                    {CONNECTOR_ANCHOR_SPECS.map((sp) => (
                      <option key={`ea-${sp.id}`} value={sp.id}>
                        {sp.label}
                      </option>
                    ))}
                  </select>
                </div>

                {arrow.endConnection && (
                  <label className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold text-[var(--hud-ink-soft)]">
                    <span>
                      Perimeter ({Math.round((arrow.endConnection.boundaryT ?? 0) * 100)}%)
                    </span>
                    <input
                      type="range"
                      aria-label="End boundary perimeter position"
                      min={0}
                      max={99}
                      step={1}
                      value={Math.round((arrow.endConnection.boundaryT ?? 0) * 100)}
                      onChange={(e) => {
                        if (!arrow.endConnection) return;
                        connectArrowEndpoint(
                          arrow.id,
                          'end',
                          arrow.endConnection.targetKind,
                          arrow.endConnection.targetId,
                          'boundary',
                          { boundaryT: Number(e.target.value) / 100 }
                        );
                      }}
                      className="w-28 accent-[#2B2118]"
                    />
                  </label>
                )}
              </div>
            </div>
          </section>

          {/* 1. PATH SECTION */}
          <section
            aria-label="Path controls"
            className={[
              'flex flex-col gap-2 border-b border-dashed border-[var(--hud-paper-border)]/50 pb-2.5',
              arrow.locked ? 'opacity-50 pointer-events-none' : '',
            ].join(' ')}
          >
            <div className="flex items-center justify-between">
              <span className="font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-ink-soft)]">
                Path &amp; Branches
              </span>
              <button
                type="button"
                onClick={() => reverseDirection(arrow.id)}
                title="Reverse arrow direction and swap arrowheads"
                className="hud-key flex h-6 items-center gap-1 rounded-[2px] px-1.5 text-[11px] font-bold"
              >
                <ArrowLeftRight className="h-3 w-3" />
                <span>Reverse</span>
              </button>
            </div>

            {/* Convert Whole Arrow: Straight / Curved / Elbow */}
            <div className="grid grid-cols-3 gap-1">
              {(['straight', 'curved', 'elbow'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={allKindsSame && activeSegKind === kind}
                  onClick={() => convertAllSegmentsKind(arrow.id, kind)}
                  className="hud-key h-7 rounded-[2px] px-1.5 text-[11px] font-bold capitalize"
                >
                  {kind}
                </button>
              ))}
            </div>

            {/* Interactive Editing Modes: Edit Path, Add Point, Remove Point, Add Branch */}
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                aria-pressed={interactionMode === 'edit-path'}
                onClick={() =>
                  setInteractionMode(
                    interactionMode === 'edit-path' ? 'select' : 'edit-path'
                  )
                }
                className="hud-key flex h-7 items-center justify-center gap-1 rounded-[2px] px-2 text-[11px] font-bold"
              >
                <Spline className="h-3 w-3" />
                <span>Edit Path</span>
              </button>

              <button
                type="button"
                aria-pressed={interactionMode === 'add-point'}
                onClick={() =>
                  setInteractionMode(
                    interactionMode === 'add-point' ? 'select' : 'add-point'
                  )
                }
                className="hud-key flex h-7 items-center justify-center gap-1 rounded-[2px] px-2 text-[11px] font-bold"
              >
                <Plus className="h-3 w-3" />
                <span>Add Point</span>
              </button>

              <button
                type="button"
                aria-pressed={interactionMode === 'delete-point'}
                disabled={arrow.nodes.length <= 2}
                onClick={() =>
                  setInteractionMode(
                    interactionMode === 'delete-point' ? 'select' : 'delete-point'
                  )
                }
                className="hud-key flex h-7 items-center justify-center gap-1 rounded-[2px] px-2 text-[11px] font-bold"
              >
                <Minus className="h-3 w-3" />
                <span>Delete Point</span>
              </button>

              <button
                type="button"
                aria-pressed={interactionMode === 'add-branch'}
                onClick={() =>
                  setInteractionMode(
                    interactionMode === 'add-branch' ? 'select' : 'add-branch'
                  )
                }
                className="hud-key flex h-7 items-center justify-center gap-1 rounded-[2px] px-2 text-[11px] font-bold"
              >
                <GitBranch className="h-3 w-3" />
                <span>Add Branch</span>
              </button>
            </div>

            {/* Segment converter + quick Extend / Remove Selected Node */}
            <div className="flex flex-wrap items-center justify-between gap-1 pt-0.5">
              <span className="text-[11px] font-bold text-[var(--hud-ink-soft)]">
                Seg #{activeSegIdx + 1}:
              </span>
              <div className="flex items-center gap-1">
                {(['straight', 'curved', 'elbow'] as const).map((k) => (
                  <button
                    key={`seg-${k}`}
                    type="button"
                    aria-pressed={activeSegKind === k}
                    onClick={() => convertSegmentKind(arrow.id, activeSegIdx, k)}
                    className="hud-key rounded-[2px] px-1.5 py-0.5 text-[10px] font-bold capitalize"
                  >
                    {k}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const last = arrow.nodes[arrow.nodes.length - 1];
                    const prev = arrow.nodes[arrow.nodes.length - 2] ?? last;
                    const dx = last.x - prev.x;
                    const dy = last.y - prev.y;
                    const len = Math.hypot(dx, dy) || 1;
                    appendPointToArrow(
                      arrow.id,
                      last.x + (dx / len) * 1.4,
                      last.y + (dy / len) * 1.4,
                      bounds
                    );
                  }}
                  title="Extend arrow by appending a new point"
                  className="hud-key rounded-[2px] px-1.5 py-0.5 text-[10px] font-bold"
                >
                  + Extend
                </button>
              </div>
            </div>
          </section>

          {/* 2. APPEARANCE SECTION */}
          <section
            aria-label="Appearance controls"
            className={[
              'flex flex-col gap-2 border-b border-dashed border-[var(--hud-paper-border)]/50 pb-2.5',
              arrow.locked ? 'opacity-50 pointer-events-none' : '',
            ].join(' ')}
          >
            <span className="font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-ink-soft)]">
              Appearance
            </span>

            <ShapeColorControl
              label="Line Color"
              value={arrow.color}
              fallbackPickerHex="#EADBB8"
              allowTransparent={false}
              disabled={arrow.locked}
              onChange={(color) => {
                if (color) updateArrowStyle(arrow.id, { color });
              }}
            />

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 font-bold">
                <span>Line Width ({Math.round(arrow.strokeWidth * 100)})</span>
                <input
                  type="range"
                  min={MIN_ARROW_STROKE_WIDTH}
                  max={MAX_ARROW_STROKE_WIDTH}
                  step={0.005}
                  value={arrow.strokeWidth}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, {
                      strokeWidth: Number(e.target.value),
                    })
                  }
                  className="accent-[#2B2118]"
                />
              </label>

              <label className="flex flex-col gap-1 font-bold">
                <span>Opacity ({opacityPct}%)</span>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={arrow.opacity}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, { opacity: Number(e.target.value) })
                  }
                  className="accent-[#2B2118]"
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-1">
              <span className="font-bold">Stroke</span>
              <div className="flex items-center gap-1">
                {(['solid', 'dashed', 'dotted'] as const).map((dash: ArrowDashStyle) => (
                  <button
                    key={dash}
                    type="button"
                    aria-pressed={arrow.dashStyle === dash}
                    onClick={() => updateArrowStyle(arrow.id, { dashStyle: dash })}
                    className="hud-key rounded-[2px] px-1.5 py-0.5 text-[11px] font-bold capitalize"
                  >
                    {dash}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-0.5 font-bold">
                <span>Line Cap</span>
                <select
                  aria-label="Line cap style"
                  value={arrow.lineCap}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, {
                      lineCap: e.target.value as ArrowLineCap,
                    })
                  }
                  className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-1 text-xs font-bold text-[var(--hud-ink)]"
                >
                  <option value="round">Round</option>
                  <option value="butt">Butt</option>
                  <option value="square">Square</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 font-bold">
                <span>Line Join</span>
                <select
                  aria-label="Line join style"
                  value={arrow.lineJoin}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, {
                      lineJoin: e.target.value as ArrowLineJoin,
                    })
                  }
                  className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-1 text-xs font-bold text-[var(--hud-ink)]"
                >
                  <option value="miter">Miter</option>
                  <option value="round">Round</option>
                  <option value="bevel">Bevel</option>
                </select>
              </label>
            </div>
          </section>

          {/* 3. ARROWHEADS SECTION */}
          <section
            aria-label="Arrowhead controls"
            className={[
              'flex flex-col gap-2 border-b border-dashed border-[var(--hud-paper-border)]/50 pb-2.5',
              arrow.locked ? 'opacity-50 pointer-events-none' : '',
            ].join(' ')}
          >
            <span className="font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-ink-soft)]">
              Arrowheads
            </span>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-0.5 font-bold">
                <span>Start Head</span>
                <select
                  aria-label="Start arrowhead style"
                  value={arrow.startHead}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, {
                      startHead: e.target.value as ArrowheadStyle,
                    })
                  }
                  className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-1 text-xs font-bold text-[var(--hud-ink)]"
                >
                  {ARROWHEAD_STYLES.map((st) => (
                    <option key={`start-${st.style}`} value={st.style}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-0.5 font-bold">
                <span>End Head</span>
                <select
                  aria-label="End arrowhead style"
                  value={arrow.endHead}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, {
                      endHead: e.target.value as ArrowheadStyle,
                    })
                  }
                  className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-1 text-xs font-bold text-[var(--hud-ink)]"
                >
                  {ARROWHEAD_STYLES.map((st) => (
                    <option key={`end-${st.style}`} value={st.style}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 items-end">
              <label className="flex flex-col gap-0.5 font-bold">
                <span>Mid Waypoint Heads</span>
                <select
                  aria-label="Intermediate arrowhead style"
                  value={arrow.intermediateHead}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, {
                      intermediateHead: e.target.value as ArrowheadStyle,
                    })
                  }
                  className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-1 text-xs font-bold text-[var(--hud-ink)]"
                >
                  {ARROWHEAD_STYLES.map((st) => (
                    <option key={`mid-${st.style}`} value={st.style}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 font-bold">
                <span>Head Size ({arrow.arrowheadSize.toFixed(1)}×)</span>
                <input
                  type="range"
                  min={MIN_ARROWHEAD_SIZE}
                  max={MAX_ARROWHEAD_SIZE}
                  step={0.1}
                  value={arrow.arrowheadSize}
                  onChange={(e) =>
                    updateArrowStyle(arrow.id, {
                      arrowheadSize: Number(e.target.value),
                    })
                  }
                  className="accent-[#2B2118]"
                />
              </label>
            </div>
          </section>

          {/* 4. GEOMETRY SECTION */}
          <section
            aria-label="Geometry controls"
            className={[
              'flex flex-col gap-2 border-b border-dashed border-[var(--hud-paper-border)]/50 pb-2.5',
              arrow.locked ? 'opacity-50 pointer-events-none' : '',
            ].join(' ')}
          >
            <div className="flex items-center justify-between">
              <span className="font-hud-heading text-[11px] tracking-[0.08em] text-[var(--hud-ink-soft)]">
                Geometry &amp; Nodes
              </span>
              {!isBranch && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateArrowStyle(arrow.id, { rotationDeltaRad: Math.PI / 12 })
                    }
                    title="Rotate arrow +15°"
                    aria-label="Rotate +15 degrees"
                    className="hud-key flex h-6 items-center gap-0.5 rounded-[2px] px-1.5 text-[10px] font-bold"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>+15°</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateArrowStyle(arrow.id, { rotationDeltaRad: -Math.PI / 12 })
                    }
                    title="Rotate arrow -15°"
                    aria-label="Rotate -15 degrees"
                    className="hud-key flex h-6 items-center gap-0.5 rounded-[2px] px-1.5 text-[10px] font-bold"
                  >
                    <RotateCw className="h-3 w-3" />
                    <span>-15°</span>
                  </button>
                </div>
              )}
            </div>

            {activeNode && (
              <div className="flex flex-col gap-1.5 rounded-[2px] border border-[var(--hud-paper-border)]/40 bg-[var(--hud-key-bg)]/45 p-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold">
                    Point #{activeNodeIdx + 1}
                    {isNodeAttachedRoot && arrow.attachment
                      ? ` (Branch @ seg ${arrow.attachment.segmentIndex + 1}, ${Math.round(arrow.attachment.t * 100)}%)`
                      : ''}
                  </span>
                  {arrow.nodes.length > 2 && !isNodeAttachedRoot && (
                    <button
                      type="button"
                      onClick={() => removePoint(arrow.id, activeNodeIdx)}
                      className="hud-key rounded-[2px] px-1.5 py-0.5 text-[10px] font-bold text-[var(--hud-red)]"
                    >
                      Remove Pt
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex flex-col gap-0.5 font-bold">
                    <span>X (u)</span>
                    <input
                      type="number"
                      step={0.1}
                      disabled={isNodeAttachedRoot}
                      value={Number(activeNode.x.toFixed(2))}
                      onChange={(e) => {
                        const nx = Number(e.target.value);
                        if (!Number.isFinite(nx)) return;
                        startNodeEdit(arrow.id, activeNodeIdx, 'node');
                        moveNodeOrHandle(
                          arrow.id,
                          activeNodeIdx,
                          'node',
                          nx,
                          activeNode.y,
                          bounds
                        );
                        endNodeEdit();
                      }}
                      className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 text-xs font-bold text-[var(--hud-ink)] disabled:opacity-60"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 font-bold">
                    <span>Y (u)</span>
                    <input
                      type="number"
                      step={0.1}
                      disabled={isNodeAttachedRoot}
                      value={Number(activeNode.y.toFixed(2))}
                      onChange={(e) => {
                        const ny = Number(e.target.value);
                        if (!Number.isFinite(ny)) return;
                        startNodeEdit(arrow.id, activeNodeIdx, 'node');
                        moveNodeOrHandle(
                          arrow.id,
                          activeNodeIdx,
                          'node',
                          activeNode.x,
                          ny,
                          bounds
                        );
                        endNodeEdit();
                      }}
                      className="rounded-[2px] border border-[var(--hud-ink)] bg-[var(--hud-key-bg)] px-1.5 py-0.5 text-xs font-bold text-[var(--hud-ink)] disabled:opacity-60"
                    />
                  </label>
                </div>
                <span className="text-[10px] font-semibold text-[var(--hud-ink-soft)]">
                  Bounds center: ({bb.centerX.toFixed(1)}, {bb.centerY.toFixed(1)})
                </span>
              </div>
            )}
          </section>

          {/* 5. SHARED LAYER ORDER */}
          <div className="flex items-center justify-between">
            <span className="font-bold">Layer Order</span>
            <LayerOrderButtons kind="arrow" id={arrow.id} compact />
          </div>
        </div>
      </div>
    </aside>
  );
}
