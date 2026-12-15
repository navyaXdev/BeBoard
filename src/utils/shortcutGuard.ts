export interface NoteZoomShortcutContext {
  editingNoteId: string | null;
  selectedNoteId: string | null;
  isTypingInInput: boolean;
  isColorPopoverOpen: boolean;
  isViewsOpen: boolean;
  isDialogOpen?: boolean;
  isDragging: boolean;
  hasModifier: boolean;
}

/**
 * Guard determining whether pressing `Z` triggers "Zoom to note".
 * Must return false whenever typing, popovers or dialogs are open, dragging, modifiers are held,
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
  if (ctx.isDragging) return false;
  if (!ctx.selectedNoteId) return false;
  return true;
}
