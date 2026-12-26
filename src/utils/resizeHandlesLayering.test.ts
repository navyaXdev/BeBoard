import { beforeEach, describe, expect, it } from 'vitest';
import { useBoardStore } from '../store/useBoardStore';
import { DEFAULT_BOUNDS, getBoardDimensions } from '../types/board';
import { FLOATING_TOOLBAR_Z_INDEX_RANGE } from './floatingToolbar';
import resizeHandlesSource from '../components/board/ResizeHandles.tsx?raw';

describe('ResizeHandles drag badge layering and resize lifecycle (AUD-HUD-02)', () => {
  beforeEach(() => {
    useBoardStore.setState({
      bounds: { ...DEFAULT_BOUNDS },
      past: [],
      future: [],
      draggingHandle: null,
      dragStartBounds: null,
    });
  });

  it('activates drag badge state only during an active resize and preserves board resize geometry', () => {
    expect(useBoardStore.getState().draggingHandle).toBeNull();

    useBoardStore.getState().startDrag('e');
    expect(useBoardStore.getState().draggingHandle).toBe('e');

    const startWidth = getBoardDimensions(useBoardStore.getState().bounds).width;
    useBoardStore.getState().updateDragToWorldPoint(DEFAULT_BOUNDS.right + 2, 0);
    const resized = getBoardDimensions(useBoardStore.getState().bounds);
    expect(resized.width).toBe(startWidth + 2);
    expect(useBoardStore.getState().draggingHandle).toBe('e');

    useBoardStore.getState().endDrag();
    expect(useBoardStore.getState().draggingHandle).toBeNull();
    expect(useBoardStore.getState().past).toHaveLength(1);
  });

  it('reuses FLOATING_TOOLBAR_Z_INDEX_RANGE ([18, 0]) so the badge stays above the board and below HUD/modals', () => {
    const [maxZ, minZ] = FLOATING_TOOLBAR_Z_INDEX_RANGE;
    expect(minZ).toBe(0);
    expect(maxZ).toBe(18);
    expect(maxZ).toBeLessThan(20); // HUD chrome (z-20)
    expect(maxZ).toBeLessThan(30); // Drawers/inspectors (z-30)
    expect(maxZ).toBeLessThan(40); // Popovers (z-40)
    expect(maxZ).toBeLessThan(50); // Dialogs/toasts (z-50)
    expect(maxZ).toBeLessThan(70); // Viewers (z-[70])

    expect(resizeHandlesSource).toContain('zIndexRange={FLOATING_TOOLBAR_Z_INDEX_RANGE}');
    expect(resizeHandlesSource).toContain("pointerEvents: 'none'");
    expect(resizeHandlesSource).toContain('{activeHandleDef && (');
  });
});
