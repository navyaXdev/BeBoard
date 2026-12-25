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

export interface LayerShortcutContext {
  selectedItemId: string | null;
  hasOpenEditor: boolean;
  isTypingInInput: boolean;
  isDialogOpen: boolean;
  isViewerOpen: boolean;
  isViewsOpen: boolean;
  isDragging: boolean;
}

/**
 * Guard determining whether layer-ordering shortcuts (Ctrl/Cmd+[ / ] and Ctrl+Shift+[ / ])
 * or layer history shortcuts (Ctrl+Alt+Z / Y) may fire safely.
 */
export function shouldTriggerLayerShortcut(ctx: LayerShortcutContext): boolean {
  if (ctx.hasOpenEditor) return false;
  if (ctx.isTypingInInput) return false;
  if (ctx.isDialogOpen) return false;
  if (ctx.isViewerOpen) return false;
  if (ctx.isViewsOpen) return false;
  if (ctx.isDragging) return false;
  return true;
}
