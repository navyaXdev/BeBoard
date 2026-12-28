import { create } from 'zustand';
import type { CameraPresetId, MouseMode } from '../types/camera';
import {
  readCaseStorageItem,
  writeCaseStorageItem,
} from '../utils/workspaceStorage';

const CAMERA_STORAGE_KEY = 'beboard.camera.v1';

function isValidMouseMode(value: unknown): value is MouseMode {
  return value === 'pan' || value === 'orbit' || value === 'locked';
}

function loadMouseMode(): MouseMode {
  try {
    const raw = readCaseStorageItem(CAMERA_STORAGE_KEY);
    if (!raw) return 'pan';
    const parsed = JSON.parse(raw) as { mouseMode?: unknown };
    return isValidMouseMode(parsed?.mouseMode) ? parsed.mouseMode : 'pan';
  } catch {
    return 'pan';
  }
}

function saveMouseMode(mouseMode: MouseMode): void {
  try {
    writeCaseStorageItem(CAMERA_STORAGE_KEY, JSON.stringify({ mouseMode }));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

export interface NoteZoomTarget {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  targetHeightFraction?: number;
  nonce: number;
}

interface CameraStoreState {
  activePreset: CameraPresetId | null;
  requestedPreset: CameraPresetId | null;
  presetNonce: number;
  noteZoomTarget: NoteZoomTarget | null;
  mouseMode: MouseMode;
  isViewsOpen: boolean;

  getBoardCenterPoint: (() => { x: number; y: number } | null) | null;
  projectWorldToScreen:
    | ((x: number, y: number, z?: number) => { x: number; y: number } | null)
    | null;

  selectPreset: (preset: CameraPresetId) => void;
  clearRequestedPreset: () => void;
  setActivePreset: (preset: CameraPresetId | null) => void;
  zoomToNote: (
    x: number,
    y: number,
    width: number,
    height: number,
    rotation: number,
    targetHeightFraction?: number
  ) => void;
  clearNoteZoomTarget: () => void;
  setMouseMode: (mode: MouseMode) => void;
  hydrateCamera: () => void;
  setViewsOpen: (open: boolean) => void;
  toggleViewsOpen: () => void;
  registerCameraProjectors: (
    getCenter: (() => { x: number; y: number } | null) | null,
    project:
      | ((x: number, y: number, z?: number) => { x: number; y: number } | null)
      | null
  ) => void;
}

export const useCameraStore = create<CameraStoreState>((set) => ({
  // Startup view is always Angled
  activePreset: 'angled',
  requestedPreset: null,
  presetNonce: 0,
  noteZoomTarget: null,
  mouseMode: loadMouseMode(),
  isViewsOpen: false,

  getBoardCenterPoint: null,
  projectWorldToScreen: null,

  selectPreset: (preset) =>
    set((s) => ({
      activePreset: preset,
      requestedPreset: preset,
      presetNonce: s.presetNonce + 1,
    })),

  clearRequestedPreset: () => set({ requestedPreset: null }),

  setActivePreset: (preset) => set({ activePreset: preset }),

  zoomToNote: (x, y, width, height, rotation, targetHeightFraction) =>
    set((s) => ({
      activePreset: null,
      noteZoomTarget: {
        x,
        y,
        width,
        height,
        rotation,
        targetHeightFraction,
        nonce: (s.noteZoomTarget?.nonce ?? 0) + 1,
      },
    })),

  clearNoteZoomTarget: () => set({ noteZoomTarget: null }),

  setMouseMode: (mode) => {
    saveMouseMode(mode);
    set({ mouseMode: mode });
  },

  hydrateCamera: () => {
    set({
      mouseMode: loadMouseMode(),
      activePreset: 'angled',
      requestedPreset: 'angled',
      presetNonce: Date.now(),
      noteZoomTarget: null,
      isViewsOpen: false,
    });
  },

  setViewsOpen: (open) => set({ isViewsOpen: open }),
  toggleViewsOpen: () => set((s) => ({ isViewsOpen: !s.isViewsOpen })),

  registerCameraProjectors: (getCenter, project) =>
    set({ getBoardCenterPoint: getCenter, projectWorldToScreen: project }),
}));
