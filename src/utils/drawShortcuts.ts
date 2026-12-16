import type { CameraPresetId } from '../types/camera';

export type DockShortcutTool =
  | 'select'
  | 'rect'
  | 'diamond'
  | 'ellipse'
  | 'arrow'
  | 'line'
  | 'draw'
  | 'textbox'
  | 'eyedropper';

export interface DockShortcutDescriptor {
  id: string;
  label: string;
  keys: string;
  group: 'tools' | 'navigation' | 'actions' | 'camera';
  whenDockOpenOnly?: boolean;
}

export const CODE_CAMERA_PRESETS: Record<string, CameraPresetId> = {
  Digit1: 'front',
  Digit2: 'angled',
  Digit3: 'topDown',
  Digit4: 'left',
  Digit5: 'right',
  Digit6: 'closeUp',
};

export const KEY_CAMERA_PRESETS: Record<string, CameraPresetId> = {
  '1': 'front',
  '2': 'angled',
  '3': 'topDown',
  '4': 'left',
  '5': 'right',
  '6': 'closeUp',
};

export const DRAW_SHORTCUTS_REFERENCE: ReadonlyArray<DockShortcutDescriptor> = [
  { id: 'lock', label: 'Keep selected tool active (Lock)', keys: 'Q', group: 'tools', whenDockOpenOnly: true },
  { id: 'hand', label: 'Hand (pan / orbit per mouse mode)', keys: 'H or Hold Space', group: 'tools', whenDockOpenOnly: true },
  { id: 'select', label: 'Select / Move / Resize', keys: 'V or 1', group: 'tools', whenDockOpenOnly: true },
  { id: 'rect', label: 'Rectangle', keys: 'R or 2', group: 'tools', whenDockOpenOnly: true },
  { id: 'diamond', label: 'Diamond', keys: 'D or 3', group: 'tools', whenDockOpenOnly: true },
  { id: 'ellipse', label: 'Ellipse', keys: 'O or 4', group: 'tools', whenDockOpenOnly: true },
  { id: 'arrow', label: 'Arrow', keys: 'A or 5', group: 'tools', whenDockOpenOnly: true },
  { id: 'line', label: 'Line', keys: 'L or 6', group: 'tools', whenDockOpenOnly: true },
  { id: 'draw', label: 'Draw (Pen / Pencil / Chalk)', keys: 'P or 7', group: 'tools', whenDockOpenOnly: true },
  { id: 'textbox', label: 'Text', keys: 'T or 8', group: 'tools', whenDockOpenOnly: true },
  { id: 'image', label: 'Insert Photo', keys: '9', group: 'tools', whenDockOpenOnly: true },
  { id: 'eraser', label: 'Eraser (freehand strokes)', keys: 'E or 0', group: 'tools', whenDockOpenOnly: true },
  { id: 'eyedropper', label: 'Eyedropper (pick colour)', keys: 'I', group: 'tools', whenDockOpenOnly: true },
  { id: 'undo-draw', label: 'Undo drawing (Dock open)', keys: 'Ctrl+Z', group: 'actions', whenDockOpenOnly: true },
  { id: 'redo-draw', label: 'Redo drawing (Dock open)', keys: 'Ctrl+Y / Ctrl+Shift+Z', group: 'actions', whenDockOpenOnly: true },
  { id: 'copy-style', label: 'Copy style', keys: 'Ctrl+Alt+C', group: 'actions', whenDockOpenOnly: true },
  { id: 'paste-style', label: 'Paste style', keys: 'Ctrl+Alt+V', group: 'actions', whenDockOpenOnly: true },
  { id: 'dup', label: 'Duplicate selected annotations', keys: 'Ctrl+D', group: 'actions' },
  { id: 'sel-all', label: 'Select all annotations', keys: 'Ctrl+A', group: 'actions', whenDockOpenOnly: true },
  { id: 'del', label: 'Delete selected annotations', keys: 'Delete or Backspace', group: 'actions' },
  { id: 'cam-open', label: 'Camera views 1–6 (while Dock open)', keys: 'Alt+1 .. Alt+6', group: 'camera', whenDockOpenOnly: true },
  { id: 'cam-closed', label: 'Camera views 1–6 (Dock closed)', keys: '1 .. 6', group: 'camera' },
  { id: 'undo-board', label: 'Undo / Redo board size (Dock closed)', keys: 'Ctrl+Z / Ctrl+Y', group: 'navigation' },
  { id: 'grid', label: 'Toggle planning grid', keys: 'G', group: 'navigation' },
  { id: 'note', label: 'New Sticky Note', keys: 'N', group: 'navigation' },
  { id: 'zoom', label: 'Zoom to selected item', keys: 'Z', group: 'navigation' },
  { id: 'help', label: 'Toggle Shortcuts help', keys: '?', group: 'navigation' },
];

export type DrawKeyAction =
  | { type: 'selectDockTool'; tool: DockShortcutTool }
  | { type: 'toggleLock' }
  | { type: 'toggleHand' }
  | { type: 'toggleEraser' }
  | { type: 'openImagePicker' }
  | { type: 'undoDrawing' }
  | { type: 'redoDrawing' }
  | { type: 'undoBoardSize' }
  | { type: 'redoBoardSize' }
  | { type: 'duplicateAnnotations' }
  | { type: 'selectAllAnnotations' }
  | { type: 'deleteAnnotations' }
  | { type: 'copyStyle' }
  | { type: 'pasteStyle' }
  | { type: 'cameraPreset'; preset: CameraPresetId }
  | { type: 'toggleShortcutsDialog' }
  | { type: 'closeShortcutsDialog' };

export interface DrawShortcutContext {
  dockOpen: boolean;
  key: string;
  code: string;
  ctrlOrMeta: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isAltGraph: boolean;
  isDragging: boolean;
  isViewerOpen: boolean;
  isDialogOpen: boolean;
  isShortcutsDialogOpen: boolean;
  isTypingInInput: boolean;
  hasOpenEditor: boolean;
  selectedAnnotationCount: number;
  hasCopiedStyle: boolean;
  hasHigherPriorityBoardItemSelection: boolean;
}

/**
 * Resolves global and Draw-Dock keyboard shortcuts cleanly, suspending conflicting
 * board keys (`R`, `D`, `P`, `1`–`6`) while the Dock is open and moving camera presets
 * to `Alt+Digit1..Alt+Digit6`.
 */
export function resolveDrawShortcut(
  ctx: DrawShortcutContext
): DrawKeyAction | null {
  if (
    ctx.isViewerOpen ||
    ctx.isDialogOpen ||
    ctx.isTypingInInput ||
    ctx.hasOpenEditor ||
    ctx.isDragging
  ) {
    return null;
  }

  if (ctx.isAltGraph) {
    return null;
  }

  if (ctx.isShortcutsDialogOpen) {
    if (ctx.key === 'Escape' || (ctx.key === '?' && !ctx.ctrlOrMeta && !ctx.altKey)) {
      return { type: 'closeShortcutsDialog' };
    }
    return null;
  }

  const lower = ctx.key.toLowerCase();

  // `?` opens shortcuts help from either Dock state (unless modifiers held)
  if (ctx.key === '?' && !ctx.ctrlOrMeta && !ctx.altKey) {
    return { type: 'toggleShortcutsDialog' };
  }

  // Undo / Redo routing: Dock OPEN -> drawing history; Dock CLOSED -> board-size history
  if (ctx.ctrlOrMeta && !ctx.altKey && lower === 'z') {
    if (ctx.dockOpen) {
      return { type: ctx.shiftKey ? 'redoDrawing' : 'undoDrawing' };
    }
    return { type: ctx.shiftKey ? 'redoBoardSize' : 'undoBoardSize' };
  }
  if (ctx.ctrlOrMeta && !ctx.altKey && lower === 'y') {
    return ctx.dockOpen ? { type: 'redoDrawing' } : { type: 'redoBoardSize' };
  }

  // Copy / Paste style (Dock open, Ctrl+Alt+C / Ctrl+Alt+V)
  if (ctx.dockOpen && ctx.ctrlOrMeta && ctx.altKey && !ctx.shiftKey) {
    if (lower === 'c' && ctx.selectedAnnotationCount > 0) {
      return { type: 'copyStyle' };
    }
    if (lower === 'v' && ctx.selectedAnnotationCount > 0 && ctx.hasCopiedStyle) {
      return { type: 'pasteStyle' };
    }
    return null;
  }

  // Duplicate / Select All
  if (ctx.ctrlOrMeta && !ctx.altKey && !ctx.shiftKey) {
    if (lower === 'd' && ctx.selectedAnnotationCount > 0) {
      return { type: 'duplicateAnnotations' };
    }
    if (lower === 'a' && ctx.dockOpen) {
      return { type: 'selectAllAnnotations' };
    }
    return null;
  }

  // Alt + Digit1..Digit6 -> Camera presets when Dock is open (uses event.code for Option/layout safety)
  if (ctx.dockOpen && !ctx.ctrlOrMeta && ctx.altKey) {
    const preset = CODE_CAMERA_PRESETS[ctx.code];
    return preset ? { type: 'cameraPreset', preset } : null;
  }

  // Reject any remaining Ctrl / Meta / Alt combos
  if (ctx.ctrlOrMeta || ctx.altKey) {
    return null;
  }

  // Delete / Backspace on selected annotations (Backspace NEVER deletes notes/photos/docs/ropes)
  if (ctx.key === 'Backspace' && ctx.selectedAnnotationCount > 0) {
    return { type: 'deleteAnnotations' };
  }
  if (
    ctx.key === 'Delete' &&
    ctx.selectedAnnotationCount > 0 &&
    !ctx.hasHigherPriorityBoardItemSelection
  ) {
    return { type: 'deleteAnnotations' };
  }

  if (!ctx.dockOpen) {
    // Dock closed: only unmodified 1..6 camera presets handled here; R/D/P/N/G/Z/etc keep existing board behavior
    const preset = KEY_CAMERA_PRESETS[ctx.key];
    return preset ? { type: 'cameraPreset', preset } : null;
  }

  // Dock open: Excalidraw-compatible keys (uses event.key for tool digits)
  switch (lower) {
    case 'q':
      return { type: 'toggleLock' };
    case 'h':
      return { type: 'toggleHand' };
    case 'v':
      return { type: 'selectDockTool', tool: 'select' };
    case 'r':
      return { type: 'selectDockTool', tool: 'rect' };
    case 'd':
      return { type: 'selectDockTool', tool: 'diamond' };
    case 'o':
      return { type: 'selectDockTool', tool: 'ellipse' };
    case 'a':
      return { type: 'selectDockTool', tool: 'arrow' };
    case 'l':
      return { type: 'selectDockTool', tool: 'line' };
    case 'p':
      return { type: 'selectDockTool', tool: 'draw' };
    case 't':
      return { type: 'selectDockTool', tool: 'textbox' };
    case 'e':
      return { type: 'toggleEraser' };
    case 'i':
      return { type: 'selectDockTool', tool: 'eyedropper' };
  }

  switch (ctx.key) {
    case '1':
      return { type: 'selectDockTool', tool: 'select' };
    case '2':
      return { type: 'selectDockTool', tool: 'rect' };
    case '3':
      return { type: 'selectDockTool', tool: 'diamond' };
    case '4':
      return { type: 'selectDockTool', tool: 'ellipse' };
    case '5':
      return { type: 'selectDockTool', tool: 'arrow' };
    case '6':
      return { type: 'selectDockTool', tool: 'line' };
    case '7':
      return { type: 'selectDockTool', tool: 'draw' };
    case '8':
      return { type: 'selectDockTool', tool: 'textbox' };
    case '9':
      return { type: 'openImagePicker' };
    case '0':
      return { type: 'toggleEraser' };
    default:
      return null;
  }
}

/**
 * Returns true if pressing `R`, `D`, `P`, or `1`–`6` should be suppressed on the
 * fallback board handler because the Draw Dock is currently open.
 */
export function isSuspendedBoardKeyWhileDockOpen(
  key: string,
  dockOpen: boolean
): boolean {
  if (!dockOpen) return false;
  const lower = key.toLowerCase();
  if (lower === 'r' || lower === 'd' || lower === 'p') return true;
  return key >= '1' && key <= '6';
}

export interface TempHandSpaceContext {
  dockOpen: boolean;
  key: string;
  repeat: boolean;
  ctrlOrMeta: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isAltGraph: boolean;
  isViewerOpen: boolean;
  isDialogOpen: boolean;
  isShortcutsDialogOpen: boolean;
  isTypingInInput: boolean;
  hasOpenEditor: boolean;
  isDragging: boolean;
  isInteractiveFocused: boolean;
  isMenuOrPopoverOpen: boolean;
}

/**
 * Returns true ONLY when pressing `Space` should engage temporary Hand navigation
 * and call `preventDefault()`.
 */
export function shouldActivateTempHandOnSpace(
  ctx: TempHandSpaceContext
): boolean {
  if (!ctx.dockOpen) return false;
  if (ctx.key !== ' ' && ctx.key !== 'Spacebar') return false;
  if (ctx.repeat) return false;
  if (ctx.ctrlOrMeta || ctx.altKey || ctx.shiftKey || ctx.isAltGraph) return false;
  if (
    ctx.isViewerOpen ||
    ctx.isDialogOpen ||
    ctx.isShortcutsDialogOpen ||
    ctx.isTypingInInput ||
    ctx.hasOpenEditor ||
    ctx.isDragging ||
    ctx.isInteractiveFocused ||
    ctx.isMenuOrPopoverOpen
  ) {
    return false;
  }
  return true;
}

export function isInteractiveFocusElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName.toUpperCase();
  if (
    tag === 'BUTTON' ||
    tag === 'A' ||
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT'
  ) {
    return true;
  }
  if (el.isContentEditable) return true;
  const role = el.getAttribute?.('role');
  if (
    role === 'button' ||
    role === 'menuitem' ||
    role === 'menuitemcheckbox' ||
    role === 'radio' ||
    role === 'tab' ||
    role === 'dialog'
  ) {
    return true;
  }
  return Boolean(
    el.closest?.(
      'button, a, input, textarea, select, [role="button"], [role="menuitem"], [role="dialog"], [contenteditable="true"]'
    )
  );
}

/**
 * Registers window `keyup` (Space), `blur`, and document `visibilitychange` handlers
 * so temporary Space-held Hand navigation always clears cleanly.
 */
export function attachTempHandReleaseListeners(
  win: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  doc: Pick<Document, 'addEventListener' | 'removeEventListener' | 'hidden'>,
  onRelease: () => void
): () => void {
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Spacebar') {
      onRelease();
    }
  };
  const onBlur = () => {
    onRelease();
  };
  const onVisibility = () => {
    if (doc.hidden) {
      onRelease();
    }
  };

  win.addEventListener('keyup', onKeyUp as EventListener, true);
  win.addEventListener('blur', onBlur);
  doc.addEventListener('visibilitychange', onVisibility);

  return () => {
    win.removeEventListener('keyup', onKeyUp as EventListener, true);
    win.removeEventListener('blur', onBlur);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}
