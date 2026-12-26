import { create } from 'zustand';

export const DELETE_TOAST_DURATION_MS = 5000;
export const DEFAULT_DELETE_TOAST_MESSAGE = 'Deleted selected items';

let hideTimer: ReturnType<typeof setTimeout> | null = null;

function clearHideTimer(): void {
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

interface DeleteToastState {
  visible: boolean;
  message: string;
  nonce: number;
  showDeleteToast: (message?: string) => void;
  dismissDeleteToast: () => void;
}

export const useDeleteToastStore = create<DeleteToastState>((set) => ({
  visible: false,
  message: DEFAULT_DELETE_TOAST_MESSAGE,
  nonce: 0,

  showDeleteToast: (message = DEFAULT_DELETE_TOAST_MESSAGE) => {
    clearHideTimer();
    set((s) => ({
      visible: true,
      message,
      nonce: s.nonce + 1,
    }));
    // Auto-dismiss after exactly 5s without touching undo/redo history
    hideTimer = setTimeout(() => {
      hideTimer = null;
      set({ visible: false });
    }, DELETE_TOAST_DURATION_MS);
  },

  dismissDeleteToast: () => {
    clearHideTimer();
    set({ visible: false });
  },
}));
