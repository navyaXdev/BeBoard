export interface NoteZoomShortcutContext {
  editingNoteId: string | null;
  selectedNoteId: string | null;
  isTypingInInput: boolean;
  isColorPopoverOpen: boolean;
  isViewsOpen: boolean;
  isDialogOpen?: boolean;
  isViewerOpen?: boolean;
  isDragging: boolean;
  hasModifier: boolean;
}

/**
 * Guard determining whether pressing `Z` triggers "Zoom to note".
 * Must return false whenever typing, popovers, viewers or dialogs are open, dragging, modifiers are held,
 * or no item is currently selected.
 */
export function shouldTriggerNoteZoomShortcut(
  ctx: NoteZoomShortcutContext
): boolean {
  if (ctx.hasModifier) return false;
  if (ctx.editingNoteId !== null) return false;
  if (ctx.isTypingInInput) return false;
  if (ctx.isColorPopoverOpen) return false;
  if (ctx.isViewsOpen) return false;
  if (ctx.isDialogOpen) return false;
  if (ctx.isViewerOpen) return false;
  if (ctx.isDragging) return false;
  if (!ctx.selectedNoteId) return false;
  return true;
}

export interface ViewShortcutContext {
  selectedItemId: string | null;
  editingNoteId: string | null;
  isTypingInInput: boolean;
  isDialogOpen: boolean;
  isViewerOpen: boolean;
  ropeMode: boolean;
  isDragging: boolean;
  hasModifier: boolean;
}

/**
 * Guard determining whether pressing `Enter` opens the selected item's read-only viewer.
 */
export function shouldTriggerViewShortcut(ctx: ViewShortcutContext): boolean {
  if (ctx.hasModifier) return false;
  if (ctx.isTypingInInput) return false;
  if (ctx.editingNoteId !== null) return false;
  if (ctx.isDialogOpen) return false;
  if (ctx.isViewerOpen) return false;
  if (ctx.ropeMode) return false;
  if (ctx.isDragging) return false;
  if (!ctx.selectedItemId) return false;
  return true;
}

export type AnnotationShortcutAction =
  | 'duplicateAnnotations'
  | 'selectAllAnnotations'
  | 'deleteAnnotations';

export interface AnnotationShortcutContext {
  key: string;
  ctrlOrMeta: boolean;
  altKey: boolean;
  isDragging: boolean;
  isViewerOpen: boolean;
  isDialogOpen: boolean;
  isTypingInInput: boolean;
  hasOpenEditor: boolean;
  activeTool: string | null;
  selectedAnnotationCount: number;
  hasHigherPriorityBoardItemSelection: boolean;
}

/**
 * Resolves Phase 3 annotation shortcuts (`Ctrl+D`, `Ctrl+A`, `Backspace`, `Delete`)
 * strictly behind active viewers, dialogs, inputs, and inline editors, while never
 * allowing `Backspace` to delete sticky notes, photos, PDFs, or ropes.
 */
export function resolveAnnotationShortcutAction(
  ctx: AnnotationShortcutContext
): AnnotationShortcutAction | null {
  if (
    ctx.isViewerOpen ||
    ctx.isDialogOpen ||
    ctx.isTypingInInput ||
    ctx.hasOpenEditor ||
    ctx.isDragging ||
    ctx.altKey
  ) {
    return null;
  }

  const lower = ctx.key.toLowerCase();
  if (ctx.ctrlOrMeta) {
    if (lower === 'd' && ctx.selectedAnnotationCount > 0) {
      return 'duplicateAnnotations';
    }
    if (lower === 'a' && ctx.activeTool === 'select') {
      return 'selectAllAnnotations';
    }
    return null;
  }

  if (ctx.key === 'Backspace' && ctx.selectedAnnotationCount > 0) {
    return 'deleteAnnotations';
  }

  if (
    ctx.key === 'Delete' &&
    ctx.selectedAnnotationCount > 0 &&
    !ctx.hasHigherPriorityBoardItemSelection
  ) {
    return 'deleteAnnotations';
  }

  return null;
}
