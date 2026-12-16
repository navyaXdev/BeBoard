import { describe, expect, it, vi } from 'vitest';
import {
  attachTempHandReleaseListeners,
  isInteractiveFocusElement,
  isSuspendedBoardKeyWhileDockOpen,
  resolveDrawShortcut,
  shouldActivateTempHandOnSpace,
} from './drawShortcuts';

function baseCtx(
  overrides: Partial<Parameters<typeof resolveDrawShortcut>[0]> = {}
): Parameters<typeof resolveDrawShortcut>[0] {
  return {
    dockOpen: true,
    key: 'r',
    code: 'KeyR',
    ctrlOrMeta: false,
    altKey: false,
    shiftKey: false,
    isAltGraph: false,
    isDragging: false,
    isViewerOpen: false,
    isDialogOpen: false,
    isShortcutsDialogOpen: false,
    isTypingInInput: false,
    hasOpenEditor: false,
    selectedAnnotationCount: 0,
    hasCopiedStyle: false,
    hasHigherPriorityBoardItemSelection: false,
    ...overrides,
  };
}

describe('drawShortcuts', () => {
  it('resolves Excalidraw keys and suspends conflicting board keys when Dock is open', () => {
    expect(resolveDrawShortcut(baseCtx({ key: 'r' }))).toEqual({
      type: 'selectDockTool',
      tool: 'rect',
    });
    expect(resolveDrawShortcut(baseCtx({ key: '2' }))).toEqual({
      type: 'selectDockTool',
      tool: 'rect',
    });
    expect(resolveDrawShortcut(baseCtx({ key: 'd' }))).toEqual({
      type: 'selectDockTool',
      tool: 'diamond',
    });
    expect(resolveDrawShortcut(baseCtx({ key: '3' }))).toEqual({
      type: 'selectDockTool',
      tool: 'diamond',
    });
    expect(resolveDrawShortcut(baseCtx({ key: 'p' }))).toEqual({
      type: 'selectDockTool',
      tool: 'draw',
    });
    expect(resolveDrawShortcut(baseCtx({ key: '7' }))).toEqual({
      type: 'selectDockTool',
      tool: 'draw',
    });
    expect(resolveDrawShortcut(baseCtx({ key: '9' }))).toEqual({
      type: 'openImagePicker',
    });
    expect(resolveDrawShortcut(baseCtx({ key: 'q' }))).toEqual({
      type: 'toggleLock',
    });
    expect(resolveDrawShortcut(baseCtx({ key: 'h' }))).toEqual({
      type: 'toggleHand',
    });
    expect(resolveDrawShortcut(baseCtx({ key: 'e' }))).toEqual({
      type: 'toggleEraser',
    });
    expect(resolveDrawShortcut(baseCtx({ key: '0' }))).toEqual({
      type: 'toggleEraser',
    });
    expect(resolveDrawShortcut(baseCtx({ key: 'i' }))).toEqual({
      type: 'selectDockTool',
      tool: 'eyedropper',
    });

    for (const k of ['r', 'd', 'p', '1', '2', '3', '4', '5', '6']) {
      expect(isSuspendedBoardKeyWhileDockOpen(k, true)).toBe(true);
      expect(isSuspendedBoardKeyWhileDockOpen(k, false)).toBe(false);
    }
    expect(isSuspendedBoardKeyWhileDockOpen('n', true)).toBe(false);
    expect(isSuspendedBoardKeyWhileDockOpen('g', true)).toBe(false);
  });

  it('matches Alt+Digit camera presets via event.code when Dock is open and plain 1..6 when closed', () => {
    // Mac Option+1 can emit key="¡" while code is still "Digit1"
    expect(
      resolveDrawShortcut(
        baseCtx({
          dockOpen: true,
          key: '¡',
          code: 'Digit1',
          altKey: true,
        })
      )
    ).toEqual({ type: 'cameraPreset', preset: 'front' });

    expect(
      resolveDrawShortcut(
        baseCtx({
          dockOpen: true,
          key: '3',
          code: 'Digit3',
          altKey: true,
        })
      )
    ).toEqual({ type: 'cameraPreset', preset: 'topDown' });

    // Dock closed: plain 1..6 active, Excalidraw letters inactive
    expect(
      resolveDrawShortcut(baseCtx({ dockOpen: false, key: '4', code: 'Digit4' }))
    ).toEqual({ type: 'cameraPreset', preset: 'left' });
    expect(
      resolveDrawShortcut(baseCtx({ dockOpen: false, key: 'h', code: 'KeyH' }))
    ).toBeNull();
  });

  it('routes Ctrl+Z / Ctrl+Y between drawing history (Dock open) and board-size history (Dock closed)', () => {
    expect(
      resolveDrawShortcut(baseCtx({ dockOpen: true, key: 'z', ctrlOrMeta: true }))
    ).toEqual({ type: 'undoDrawing' });
    expect(
      resolveDrawShortcut(
        baseCtx({ dockOpen: true, key: 'z', ctrlOrMeta: true, shiftKey: true })
      )
    ).toEqual({ type: 'redoDrawing' });
    expect(
      resolveDrawShortcut(baseCtx({ dockOpen: true, key: 'y', ctrlOrMeta: true }))
    ).toEqual({ type: 'redoDrawing' });

    expect(
      resolveDrawShortcut(baseCtx({ dockOpen: false, key: 'z', ctrlOrMeta: true }))
    ).toEqual({ type: 'undoBoardSize' });
    expect(
      resolveDrawShortcut(baseCtx({ dockOpen: false, key: 'y', ctrlOrMeta: true }))
    ).toEqual({ type: 'redoBoardSize' });
  });

  it('guards against typing, dialogs, viewers, dragging, modifiers, and AltGraph', () => {
    expect(
      resolveDrawShortcut(baseCtx({ key: 'r', isTypingInInput: true }))
    ).toBeNull();
    expect(
      resolveDrawShortcut(baseCtx({ key: 'r', isViewerOpen: true }))
    ).toBeNull();
    expect(
      resolveDrawShortcut(baseCtx({ key: 'r', isDialogOpen: true }))
    ).toBeNull();
    expect(
      resolveDrawShortcut(baseCtx({ key: 'r', hasOpenEditor: true }))
    ).toBeNull();
    expect(
      resolveDrawShortcut(baseCtx({ key: 'r', isDragging: true }))
    ).toBeNull();
    expect(
      resolveDrawShortcut(baseCtx({ key: 'r', isAltGraph: true }))
    ).toBeNull();

    // Copy & Paste style
    expect(
      resolveDrawShortcut(
        baseCtx({
          key: 'c',
          ctrlOrMeta: true,
          altKey: true,
          selectedAnnotationCount: 1,
        })
      )
    ).toEqual({ type: 'copyStyle' });
    expect(
      resolveDrawShortcut(
        baseCtx({
          key: 'v',
          ctrlOrMeta: true,
          altKey: true,
          selectedAnnotationCount: 1,
          hasCopiedStyle: true,
        })
      )
    ).toEqual({ type: 'pasteStyle' });
    expect(
      resolveDrawShortcut(
        baseCtx({
          key: 'v',
          ctrlOrMeta: true,
          altKey: true,
          selectedAnnotationCount: 1,
          hasCopiedStyle: false,
        })
      )
    ).toBeNull();
  });

  it('guards temporary Space Hand activation against interactive focus, dialogs, typing, and closed Dock', () => {
    const baseSpace = {
      dockOpen: true,
      key: ' ',
      repeat: false,
      ctrlOrMeta: false,
      altKey: false,
      shiftKey: false,
      isAltGraph: false,
      isViewerOpen: false,
      isDialogOpen: false,
      isShortcutsDialogOpen: false,
      isTypingInInput: false,
      hasOpenEditor: false,
      isDragging: false,
      isInteractiveFocused: false,
      isMenuOrPopoverOpen: false,
    };

    expect(shouldActivateTempHandOnSpace(baseSpace)).toBe(true);
    expect(shouldActivateTempHandOnSpace({ ...baseSpace, dockOpen: false })).toBe(
      false
    );
    expect(shouldActivateTempHandOnSpace({ ...baseSpace, repeat: true })).toBe(
      false
    );
    expect(
      shouldActivateTempHandOnSpace({ ...baseSpace, isInteractiveFocused: true })
    ).toBe(false);
    expect(
      shouldActivateTempHandOnSpace({ ...baseSpace, isTypingInInput: true })
    ).toBe(false);
    expect(
      shouldActivateTempHandOnSpace({ ...baseSpace, isDialogOpen: true })
    ).toBe(false);

    expect(
      isInteractiveFocusElement({ tagName: 'BUTTON', isContentEditable: false } as unknown as EventTarget)
    ).toBe(true);
    expect(
      isInteractiveFocusElement({ tagName: 'A', isContentEditable: false } as unknown as EventTarget)
    ).toBe(true);
    expect(
      isInteractiveFocusElement({ tagName: 'CANVAS', isContentEditable: false } as unknown as EventTarget)
    ).toBe(false);
  });

  it('releases temporary Space Hand immediately on window blur, keyup, and hidden visibilitychange', () => {
    const winListeners = new Map<string, Set<EventListener>>();
    const docListeners = new Map<string, Set<EventListener>>();
    const mockDoc = {
      hidden: false,
      addEventListener: (type: string, fn: EventListener) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        docListeners.get(type)?.delete(fn);
      },
    };
    const mockWin = {
      addEventListener: (type: string, fn: EventListener) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        winListeners.get(type)?.delete(fn);
      },
    };

    const onRelease = vi.fn();
    const detach = attachTempHandReleaseListeners(
      mockWin as unknown as Window,
      mockDoc as unknown as Document,
      onRelease
    );

    // 1. Window blur ends temporary Hand cleanly
    winListeners.get('blur')?.forEach((fn) => fn(new Event('blur')));
    expect(onRelease).toHaveBeenCalledTimes(1);

    // 2. Hidden tab visibilitychange ends temporary Hand cleanly
    mockDoc.hidden = true;
    docListeners.get('visibilitychange')?.forEach((fn) => fn(new Event('visibilitychange')));
    expect(onRelease).toHaveBeenCalledTimes(2);

    // 3. Space keyup ends temporary Hand cleanly (other keys ignored)
    winListeners.get('keyup')?.forEach((fn) => fn({ key: 'a' } as KeyboardEvent));
    expect(onRelease).toHaveBeenCalledTimes(2);
    winListeners.get('keyup')?.forEach((fn) => fn({ key: ' ' } as KeyboardEvent));
    expect(onRelease).toHaveBeenCalledTimes(3);

    detach();
    expect(winListeners.get('blur')?.size).toBe(0);
    expect(winListeners.get('keyup')?.size).toBe(0);
    expect(docListeners.get('visibilitychange')?.size).toBe(0);
  });
});
