import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Expand,
  FileText,
  Grid3x3,
  ImagePlus,
  Link2,
  Maximize,
  Minimize,
  MoveUpRight,
  PenTool,
  Redo2,
  RotateCcw,
  Scan,
  Shapes,
  StickyNote,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useArrowsStore } from '../../store/useArrowsStore';
import { useBoardStore } from '../../store/useBoardStore';
import { useCameraStore } from '../../store/useCameraStore';
import { useDocumentsStore } from '../../store/useDocumentsStore';
import { useDrawingsStore } from '../../store/useDrawingsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { usePhotosStore } from '../../store/usePhotosStore';
import { useRopesStore } from '../../store/useRopesStore';
import { useShapesStore } from '../../store/useShapesStore';
import { ARROW_CREATION_MODES } from '../../types/arrow';
import { getBoardDimensions } from '../../types/board';
import { handlePhotoFileBatch } from '../../utils/uploadPhotos';
import { ArrowsPopover } from './ArrowsPopover';
import { ShapesPopover } from './ShapesPopover';
import { ViewsPopover } from './ViewsPopover';

interface TooltipState {
  label: string;
  shortcut?: string;
  anchorRect: DOMRect;
}

interface ToolbarButtonProps {
  buttonRef?: React.RefObject<HTMLButtonElement | null>;
  isDocButton?: boolean;
  onClick: () => void;
  tooltip: string;
  shortcut?: string;
  isToggle?: boolean;
  active?: boolean;
  expanded?: boolean;
  hasPopup?: 'dialog';
  disabled?: boolean;
  label?: string;
  onShowTooltip: (state: TooltipState) => void;
  onHideTooltip: () => void;
  children: React.ReactNode;
}

function ToolbarButton({
  buttonRef,
  isDocButton,
  onClick,
  tooltip,
  shortcut,
  isToggle = false,
  active = false,
  expanded,
  hasPopup,
  disabled = false,
  label,
  onShowTooltip,
  onHideTooltip,
  children,
}: ToolbarButtonProps) {
  const show = (el: HTMLButtonElement) => {
    onShowTooltip({
      label: tooltip,
      shortcut,
      anchorRect: el.getBoundingClientRect(),
    });
  };

  const isPressed = isToggle ? active : undefined;

  return (
    <button
      ref={buttonRef}
      data-beboard-doc-btn={isDocButton ? 'true' : undefined}
      type="button"
      aria-label={shortcut ? `${tooltip} (${shortcut})` : tooltip}
      disabled={disabled}
      aria-pressed={isPressed}
      aria-expanded={expanded}
      aria-haspopup={hasPopup}
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={onHideTooltip}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={onHideTooltip}
      onClick={(e) => {
        onHideTooltip();
        e.currentTarget.blur();
        onClick();
      }}
      className={[
        'hud-key relative flex shrink-0 items-center justify-center rounded-[3px]',
        label
          ? 'h-[40px] w-[40px] min-[1040px]:h-[44px] min-[1040px]:w-[44px] 2xl:w-auto 2xl:min-h-[44px] 2xl:px-[16px] 2xl:gap-[8px]'
          : 'h-[40px] w-[40px] min-[1040px]:h-[44px] min-[1040px]:w-[44px]',
      ].join(' ')}
    >
      <span style={{ color: 'var(--hud-icon-color)' }}>{children}</span>
      {label && (
        <span
          className="hidden 2xl:inline font-hud-heading text-[14px] leading-none tracking-[0.08em]"
          style={{ color: 'var(--hud-label-color)' }}
        >
          {label}
        </span>
      )}
      {isToggle && active && !disabled && (
        <span
          aria-hidden="true"
          className="absolute bottom-[3px] left-1/2 h-[2px] w-3.5 -translate-x-1/2 rounded-[1px] bg-[var(--hud-red)] shadow-[0_0_0_1px_rgba(234,219,184,0.45)]"
        />
      )}
    </button>
  );
}

function EdgeSafeTooltip({
  tooltip,
  deckRef,
}: {
  tooltip: TooltipState | null;
  deckRef: React.RefObject<HTMLElement | null>;
}) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!tooltip || !tipRef.current) {
      setCoords(null);
      return;
    }
    const tipWidth = tipRef.current.offsetWidth;
    const tipHeight = tipRef.current.offsetHeight;
    const margin = 8;
    const idealLeft =
      tooltip.anchorRect.left + tooltip.anchorRect.width / 2 - tipWidth / 2;
    const clampedLeft = Math.max(
      margin,
      Math.min(window.innerWidth - tipWidth - margin, idealLeft)
    );
    const deckTop = deckRef.current
      ? deckRef.current.getBoundingClientRect().top
      : tooltip.anchorRect.top;
    const top = Math.max(margin, deckTop - tipHeight - 12);
    setCoords({ left: clampedLeft, top });
  }, [tooltip, deckRef]);

  return (
    <div
      ref={tipRef}
      role="tooltip"
      aria-hidden={!tooltip}
      style={
        coords
          ? { left: `${coords.left}px`, top: `${coords.top}px` }
          : { left: '-9999px', top: '-9999px' }
      }
      className={[
        'hud-tooltip pointer-events-none fixed z-50 flex items-center gap-2 whitespace-nowrap rounded-[3px] border border-[#5B4735] bg-[#2B2118] px-2.5 py-1.5 shadow-[0_6px_14px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(234,219,184,0.2)]',
        tooltip && coords ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0',
      ].join(' ')}
    >
      <span className="font-hud-data text-xs font-semibold tracking-wide text-[#EADBB8]">
        {tooltip?.label}
      </span>
      {tooltip?.shortcut && (
        <kbd className="rounded-[2px] border border-[#EADBB8]/45 bg-[#3D2F23] px-1.5 py-0.5 font-hud-data text-xs font-bold leading-none text-[#EADBB8]">
          {tooltip.shortcut}
        </kbd>
      )}
    </div>
  );
}

export function Toolbar() {
  const bounds = useBoardStore((s) => s.bounds);
  const showGrid = useBoardStore((s) => s.showGrid);
  const isSizePanelOpen = useBoardStore((s) => s.isSizePanelOpen);
  const pastCount = useBoardStore((s) => s.past.length);
  const futureCount = useBoardStore((s) => s.future.length);

  const triggerCamera = useBoardStore((s) => s.triggerCamera);
  const toggleGrid = useBoardStore((s) => s.toggleGrid);
  const toggleSizePanel = useBoardStore((s) => s.toggleSizePanel);
  const undo = useBoardStore((s) => s.undo);
  const redo = useBoardStore((s) => s.redo);

  const isViewsOpen = useCameraStore((s) => s.isViewsOpen);
  const toggleViewsOpen = useCameraStore((s) => s.toggleViewsOpen);
  const mouseMode = useCameraStore((s) => s.mouseMode);
  const createNoteAt = useNotesStore((s) => s.createNoteAt);
  const selectNote = useNotesStore((s) => s.selectNote);
  const selectPhoto = usePhotosStore((s) => s.selectPhoto);
  const isUploadingPhoto = usePhotosStore((s) => s.isUploading);
  const uploadProgress = usePhotosStore((s) => s.uploadProgress);
  const isDocsDialogOpen = useDocumentsStore((s) => s.isDocumentsDialogOpen);
  const isPickerOpen = useDocumentsStore((s) => s.pickerSession !== null);
  const openDocumentsDialog = useDocumentsStore((s) => s.openDocumentsDialog);
  const ropeMode = useRopesStore((s) => s.ropeMode);
  const pendingFrom = useRopesStore((s) => s.pendingFrom);
  const toggleRopeMode = useRopesStore((s) => s.toggleRopeMode);
  const setRopeMode = useRopesStore((s) => s.setRopeMode);
  const isShapesPopoverOpen = useShapesStore((s) => s.isShapesPopoverOpen);
  const isShapeSelected = useShapesStore((s) => s.selectedShapeId !== null);
  const toggleShapesPopover = useShapesStore((s) => s.toggleShapesPopover);
  const setShapesPopoverOpen = useShapesStore((s) => s.setShapesPopoverOpen);
  const isArrowsPopoverOpen = useArrowsStore((s) => s.isArrowsPopoverOpen);
  const isArrowSelected = useArrowsStore((s) => s.selectedArrowId !== null);
  const toggleArrowsPopover = useArrowsStore((s) => s.toggleArrowsPopover);
  const setArrowsPopoverOpen = useArrowsStore((s) => s.setArrowsPopoverOpen);
  const arrowInteractionMode = useArrowsStore((s) => s.interactionMode);
  const activeArrowMode = useArrowsStore((s) => s.activeCreationMode);
  const cancelArrowTool = useArrowsStore((s) => s.cancelActiveTool);
  const isDrawOpen = useDrawingsStore((s) => s.isDrawOpen);
  const drawInteractionMode = useDrawingsStore((s) => s.interactionMode);
  const toggleDrawPanel = useDrawingsStore((s) => s.toggleDrawPanel);
  const closeDrawPanel = useDrawingsStore((s) => s.closeDrawPanel);
  const setDrawMode = useDrawingsStore((s) => s.setInteractionMode);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);

  const hasBottomModeHint =
    ropeMode ||
    arrowInteractionMode === 'create' ||
    arrowInteractionMode === 'add-branch' ||
    arrowInteractionMode === 'add-point' ||
    arrowInteractionMode === 'delete-point' ||
    (isDrawOpen && drawInteractionMode !== 'select');

  const handleOpenDocuments = () => {
    setRopeMode(false);
    setShapesPopoverOpen(false);
    setArrowsPopoverOpen(false);
    closeDrawPanel();
    selectNote(null);
    selectPhoto(null);
    openDocumentsDialog();
  };

  const handleAddNote = () => {
    setRopeMode(false);
    setShapesPopoverOpen(false);
    setArrowsPopoverOpen(false);
    closeDrawPanel();
    selectPhoto(null);
    const getCenter = useCameraStore.getState().getBoardCenterPoint;
    const center = getCenter ? getCenter() : { x: 0, y: 0 };
    const currentBounds = useBoardStore.getState().bounds;
    createNoteAt(center?.x ?? 0, center?.y ?? 0, currentBounds);
  };

  const handleToggleRopeMode = () => {
    setShapesPopoverOpen(false);
    setArrowsPopoverOpen(false);
    cancelArrowTool();
    closeDrawPanel();
    selectNote(null);
    selectPhoto(null);
    useDocumentsStore.getState().clearDocumentSelection();
    useShapesStore.getState().clearShapeSelection();
    useArrowsStore.getState().clearArrowSelection();
    toggleRopeMode();
  };

  const handleToggleDraw = () => {
    setRopeMode(false);
    setShapesPopoverOpen(false);
    setArrowsPopoverOpen(false);
    cancelArrowTool();
    useCameraStore.getState().setViewsOpen(false);
    toggleDrawPanel();
  };

  useEffect(() => {
    const onOpenPicker = () => {
      photoInputRef.current?.click();
    };
    window.addEventListener('beboard:open-photo-picker', onOpenPicker);
    return () => window.removeEventListener('beboard:open-photo-picker', onOpenPicker);
  }, []);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeTooltip, setActiveTooltip] = useState<TooltipState | null>(null);
  const deckRef = useRef<HTMLElement>(null);
  const viewsBtnRef = useRef<HTMLButtonElement>(null);
  const shapesBtnRef = useRef<HTMLButtonElement>(null);
  const arrowsBtnRef = useRef<HTMLButtonElement>(null);

  const { width, height } = getBoardDimensions(bounds);

  useEffect(() => {
    if (isViewsOpen) {
      setActiveTooltip(null);
    }
  }, [isViewsOpen]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveTooltip(null);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const showTooltip = useCallback((next: TooltipState) => {
    setActiveTooltip(next);
  }, []);

  const hideTooltip = useCallback(() => {
    setActiveTooltip(null);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore browser fullscreen blocks in restricted iframes
    }
  };

  return (
    <>
      {/* Top-left pinned dossier tab (aged manila paper #D8C49A) */}
      <div className="pointer-events-none fixed left-3 top-3 sm:left-4 sm:top-4 z-20">
        <div className="relative inline-block -rotate-1">
          {/* Tactile push-pin */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -top-2 z-10 -translate-x-1/2"
          >
            <div className="h-3.5 w-3.5 rounded-full border border-[#5A1B15] bg-[radial-gradient(circle_at_35%_30%,#C95448_0%,#8E2F25_58%,#521610_100%)] shadow-[0_3px_4px_rgba(0,0,0,0.65)]" />
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              toggleSizePanel();
            }}
            aria-label="Open board dimensions clipboard"
            className="hud-paper-sheet hud-paper-curl pointer-events-auto relative flex flex-col items-start rounded-[3px] px-[22px] pt-[20px] pb-[16px] text-left transition-transform duration-150 hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline-2 focus-visible:outline-[#2B2118] focus-visible:outline-offset-2"
          >
            {/* Brass corner rivets */}
            <span aria-hidden="true" className="hud-brass-rivet absolute left-2 top-2" />
            <span aria-hidden="true" className="hud-brass-rivet absolute right-2 top-2" />

            <span className="font-hud-heading text-sm leading-tight text-[var(--hud-ink)]">
              BEBOARD · CASE FILE
            </span>
            <span className="mt-1 font-hud-data text-[13px] font-bold tracking-wide text-[var(--hud-ink-soft)]">
              SIZE:{' '}
              <span className="text-[var(--hud-red)]">
                {width} × {height} u
              </span>
            </span>
          </button>
        </div>
      </div>

      {/* Bottom-left Field Controls aged manila paper note (1366px+ only; always clear above toolbar deck & mode hint pill; yields while any left-edge inspector/panel is open) */}
      {!(isShapeSelected || isArrowSelected || isDrawOpen) && (
      <div
        className={`pointer-events-none fixed left-[12px] z-20 hidden min-[1366px]:block ${
          hasBottomModeHint ? 'bottom-[142px]' : 'bottom-[104px]'
        }`}
      >
        <div className="hud-paper-sheet hud-paper-curl pointer-events-auto relative rounded-[4px] px-3 py-2">
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
          />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 bottom-1.5" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 bottom-1.5" />

          <div className="relative flex items-center justify-between gap-2">
            <div className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
              Field Controls ({mouseMode === 'pan' ? 'Pan' : mouseMode === 'orbit' ? 'Orbit' : 'Locked'})
            </div>
            <button
              type="button"
              onClick={() => setControlsCollapsed((v) => !v)}
              aria-label={controlsCollapsed ? 'Expand Field Controls' : 'Collapse Field Controls'}
              aria-expanded={!controlsCollapsed}
              className="hud-key flex h-5 w-5 items-center justify-center rounded-[2px]"
            >
              {controlsCollapsed ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          </div>
          {!controlsCollapsed && (
            <div className="mt-2 grid grid-cols-[auto_auto] items-center gap-x-[12px] gap-y-[7px]">
              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                Drag
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                {mouseMode === 'orbit' ? 'Orbit' : 'Pan'}
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                {mouseMode === 'locked' ? 'Rotation' : 'Right-Drag'}
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                {mouseMode === 'pan' ? 'Orbit' : mouseMode === 'orbit' ? 'Pan' : 'Locked'}
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                Scroll
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                Zoom
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                Double-Click
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                View / Focus
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                Enter
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                View selected
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                N / P
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                Note / Photo
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                R
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                Connect items
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                D
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                Documents
              </span>

              <kbd className="hud-keycap min-w-[98px] whitespace-nowrap rounded-[2px] px-2 py-1 text-center font-hud-data text-xs font-bold leading-none">
                [ ]
              </kbd>
              <span className="font-hud-note text-base leading-none text-[var(--hud-ink)]">
                Flip page
              </span>
            </div>
          )}
        </div>
      </div>
      )}

      {/* Edge-safe floating tooltip positioned 12px above the deck */}
      <EdgeSafeTooltip tooltip={isViewsOpen || isShapesPopoverOpen || isArrowsPopoverOpen ? null : activeTooltip} deckRef={deckRef} />

      {/* Camera Views, Shapes & Arrows Paper Popovers above the toolbar */}
      <ViewsPopover anchorRef={viewsBtnRef} deckRef={deckRef} />
      <ShapesPopover anchorRef={shapesBtnRef} deckRef={deckRef} />
      <ArrowsPopover anchorRef={arrowsBtnRef} deckRef={deckRef} />

      {/* Bottom aged manila paper control deck (no scrollbars anywhere; wraps below 960px, one row >= 960px) */}
      <div className="pointer-events-none fixed bottom-[12px] min-[1040px]:bottom-[20px] left-1/2 z-20 flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 flex-col items-center gap-1.5">
        <nav
          ref={deckRef}
          aria-label="Detective board controls"
          className="hud-paper-sheet hud-paper-curl pointer-events-auto relative flex flex-wrap items-center justify-center gap-[5px] rounded-[4px] px-[10px] py-[8px] min-[1040px]:flex-nowrap min-[1040px]:gap-0 min-[1040px]:px-[20px] min-[1040px]:py-[12px]"
        >
          {/* Thin dashed dark-brown inner stitch line inside deck padding + brass corner rivets */}
          <span
            aria-hidden="true"
            className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
          />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5 z-10" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5 z-10" />
          <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 bottom-1.5 z-10" />
          <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 bottom-1.5 z-10" />

          {/* Group 1: View */}
          <div className="contents min-[1040px]:flex min-[1040px]:shrink-0 min-[1040px]:items-center min-[1040px]:gap-[10px]">
            <span className="hidden min-[1040px]:inline font-hud-data text-[12px] font-bold uppercase tracking-[0.16em] leading-none text-[var(--hud-ink-soft)]">
              View
            </span>
            <ToolbarButton
              onClick={() => triggerCamera('zoomIn')}
              tooltip="Zoom In"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <ZoomIn className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={() => triggerCamera('zoomOut')}
              tooltip="Zoom Out"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <ZoomOut className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={() => triggerCamera('fit')}
              tooltip="Fit Board in View"
              label="Fit"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Scan className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={() => triggerCamera('reset')}
              tooltip="Reset Camera View"
              label="Reset"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <RotateCcw className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              buttonRef={viewsBtnRef}
              onClick={() => {
                setShapesPopoverOpen(false);
                setArrowsPopoverOpen(false);
                toggleViewsOpen();
              }}
              isToggle
              active={isViewsOpen}
              expanded={isViewsOpen}
              hasPopup="dialog"
              tooltip="Camera Views & Mouse Mode"
              label="Views"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Camera className="h-[20px] w-[20px]" />
            </ToolbarButton>
          </div>

          {/* Dark brown divider centered in 20px inter-group gap */}
          <div
            aria-hidden="true"
            className="hidden min-[1040px]:block mx-[9px] h-[28px] w-[2px] shrink-0 rounded-[1px] bg-[var(--hud-paper-stitch)]"
          />

          {/* Group 2: Board History */}
          <div className="contents min-[1040px]:flex min-[1040px]:shrink-0 min-[1040px]:items-center min-[1040px]:gap-[10px]">
            <span className="hidden min-[1040px]:inline font-hud-data text-[12px] font-bold uppercase tracking-[0.16em] leading-none text-[var(--hud-ink-soft)]">
              Board
            </span>
            <ToolbarButton
              onClick={undo}
              disabled={pastCount === 0}
              tooltip="Undo Size Change"
              shortcut="Ctrl+Z"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Undo2 className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={redo}
              disabled={futureCount === 0}
              tooltip="Redo Size Change"
              shortcut="Ctrl+Y"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Redo2 className="h-[20px] w-[20px]" />
            </ToolbarButton>
          </div>

          {/* Dark brown divider centered in 20px inter-group gap */}
          <div
            aria-hidden="true"
            className="hidden min-[1040px]:block mx-[9px] h-[28px] w-[2px] shrink-0 rounded-[1px] bg-[var(--hud-paper-stitch)]"
          />

          {/* Group 3: Tools */}
          <div className="contents min-[1040px]:flex min-[1040px]:shrink-0 min-[1040px]:items-center min-[1040px]:gap-[10px]">
            <span className="hidden min-[1040px]:inline font-hud-data text-[12px] font-bold uppercase tracking-[0.16em] leading-none text-[var(--hud-ink-soft)]">
              Tools
            </span>
            <ToolbarButton
              onClick={toggleGrid}
              isToggle
              active={showGrid}
              tooltip="Toggle Planning Grid"
              shortcut="G"
              label="Grid"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Grid3x3 className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={toggleSizePanel}
              isToggle
              active={isSizePanelOpen}
              tooltip="Expand & Resize Board"
              label="Size"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Expand className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={handleAddNote}
              tooltip="New Sticky Note"
              shortcut="N"
              label="Note"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <StickyNote className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <input
              ref={photoInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              aria-hidden="true"
              tabIndex={-1}
              className="hidden"
              onChange={(e) => {
                const list = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (list.length > 0) {
                  void handlePhotoFileBatch(list);
                }
              }}
            />

            <ToolbarButton
              onClick={() => {
                setRopeMode(false);
                setShapesPopoverOpen(false);
                setArrowsPopoverOpen(false);
                closeDrawPanel();
                photoInputRef.current?.click();
              }}
              disabled={isUploadingPhoto}
              tooltip={
                isUploadingPhoto && uploadProgress
                  ? `Processing Photo (${uploadProgress})`
                  : 'Add Pinned Photo'
              }
              shortcut="P"
              label={
                isUploadingPhoto && uploadProgress
                  ? uploadProgress
                  : 'Photo'
              }
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <ImagePlus className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              buttonRef={shapesBtnRef}
              onClick={() => {
                setRopeMode(false);
                setArrowsPopoverOpen(false);
                closeDrawPanel();
                useCameraStore.getState().setViewsOpen(false);
                toggleShapesPopover();
              }}
              isToggle
              active={isShapesPopoverOpen}
              expanded={isShapesPopoverOpen}
              hasPopup="dialog"
              tooltip="Shapes & Custom SVG"
              shortcut="S"
              label="Shape"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Shapes className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              buttonRef={arrowsBtnRef}
              onClick={() => {
                setRopeMode(false);
                setShapesPopoverOpen(false);
                closeDrawPanel();
                useCameraStore.getState().setViewsOpen(false);
                toggleArrowsPopover();
              }}
              isToggle
              active={
                isArrowsPopoverOpen ||
                arrowInteractionMode === 'create' ||
                arrowInteractionMode === 'add-branch'
              }
              expanded={isArrowsPopoverOpen}
              hasPopup="dialog"
              tooltip="Arrows & Editable Paths"
              shortcut="A"
              label="Arrow"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <MoveUpRight className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={handleToggleDraw}
              isToggle
              active={isDrawOpen}
              tooltip="Pen, Sketch & Eraser"
              shortcut="W"
              label="Draw"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <PenTool className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={handleToggleRopeMode}
              isToggle
              active={ropeMode}
              tooltip="Connect Items with Rope"
              shortcut="R"
              label="Rope"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <Link2 className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              isDocButton
              onClick={handleOpenDocuments}
              isToggle
              active={isDocsDialogOpen || isPickerOpen}
              tooltip="PDF Documents Library"
              shortcut="D"
              label="Doc"
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              <FileText className="h-[20px] w-[20px]" />
            </ToolbarButton>

            <ToolbarButton
              onClick={toggleFullscreen}
              isToggle
              active={isFullscreen}
              tooltip={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              onShowTooltip={showTooltip}
              onHideTooltip={hideTooltip}
            >
              {isFullscreen ? (
                <Minimize className="h-[20px] w-[20px]" />
              ) : (
                <Maximize className="h-[20px] w-[20px]" />
              )}
            </ToolbarButton>
          </div>
        </nav>

        {ropeMode && (
          <div
            role="status"
            aria-live="polite"
            className="hud-paper-sheet pointer-events-none rounded-[3px] border border-[#2B2118]/80 px-3 py-1 font-hud-data text-xs font-bold text-[var(--hud-ink)] shadow-[0_3px_8px_rgba(0,0,0,0.45)]"
          >
            {pendingFrom ? 'Click the second item' : 'Click the first item'}
          </div>
        )}

        {!ropeMode &&
          (arrowInteractionMode === 'create' ||
            arrowInteractionMode === 'add-branch' ||
            arrowInteractionMode === 'add-point' ||
            arrowInteractionMode === 'delete-point') && (
            <div
              role="status"
              aria-live="polite"
              className="hud-paper-sheet pointer-events-auto flex items-center gap-2 rounded-[3px] border border-[#2B2118]/80 px-3 py-1 font-hud-data text-xs font-bold text-[var(--hud-ink)] shadow-[0_3px_8px_rgba(0,0,0,0.45)]"
            >
              <span>
                {arrowInteractionMode === 'add-branch'
                  ? 'Branch: Click anywhere along an arrow, then drag or click endpoint'
                  : arrowInteractionMode === 'add-point'
                    ? 'Add Point: Click anywhere along the selected arrow path'
                    : arrowInteractionMode === 'delete-point'
                      ? 'Delete Point: Click any unlocked node on the selected arrow'
                      : ARROW_CREATION_MODES.find((m) => m.mode === activeArrowMode)?.hint ??
                        'Draw arrow on the board'}
              </span>
              {arrowInteractionMode === 'create' && activeArrowMode === 'multi-point' && (
                <button
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(new CustomEvent('beboard:finish-multipoint-arrow'))
                  }
                  className="hud-key rounded-[2px] px-2 py-0.5 text-[11px] font-bold"
                >
                  Finish
                </button>
              )}
              <button
                type="button"
                onClick={cancelArrowTool}
                className="hud-key rounded-[2px] px-2 py-0.5 text-[11px] font-bold"
              >
                Done (Esc)
              </button>
            </div>
          )}

        {!ropeMode && isDrawOpen && drawInteractionMode !== 'select' && (
          <div
            role="status"
            aria-live="polite"
            className="hud-paper-sheet pointer-events-auto flex items-center gap-2 rounded-[3px] border border-[#2B2118]/80 px-3 py-1 font-hud-data text-xs font-bold text-[var(--hud-ink)] shadow-[0_3px_8px_rgba(0,0,0,0.45)]"
          >
            <span>
              {drawInteractionMode === 'eraser'
                ? 'Eraser: Drag across strokes to partially or fully erase'
                : drawInteractionMode === 'sketch'
                  ? 'Sketch: Draw hand-sketched lines on the board'
                  : 'Pen: Draw smooth ink strokes on the board'}
            </span>
            <button
              type="button"
              onClick={() => setDrawMode('select')}
              className="hud-key rounded-[2px] px-2 py-0.5 text-[11px] font-bold"
            >
              Select Mode (Esc)
            </button>
          </div>
        )}
      </div>
    </>
  );
}
