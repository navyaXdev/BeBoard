export type CameraPresetId =
  | 'front'
  | 'angled'
  | 'topDown'
  | 'left'
  | 'right'
  | 'closeUp';

export type MouseMode = 'pan' | 'orbit' | 'locked';

export interface CameraPresetConfig {
  id: CameraPresetId;
  label: string;
  shortcut: string;
  description: string;
}

export const CAMERA_PRESETS: CameraPresetConfig[] = [
  { id: 'front', label: 'Front', shortcut: '1', description: 'Straight flat view' },
  { id: 'angled', label: 'Angled', shortcut: '2', description: 'Default 3D view' },
  { id: 'topDown', label: 'Top-Down', shortcut: '3', description: 'Overhead view' },
  { id: 'left', label: 'Left', shortcut: '4', description: 'Left 35° view' },
  { id: 'right', label: 'Right', shortcut: '5', description: 'Right 35° view' },
  { id: 'closeUp', label: 'Close-Up', shortcut: '6', description: 'Center close-up' },
];

export const MOUSE_MODES: Array<{ id: MouseMode; label: string; description: string }> = [
  { id: 'pan', label: 'Pan', description: 'Left-drag pans, right-drag orbits' },
  { id: 'orbit', label: 'Orbit', description: 'Left-drag orbits, right-drag pans' },
  { id: 'locked', label: 'Locked', description: 'Rotation locked, left-drag pans' },
];
