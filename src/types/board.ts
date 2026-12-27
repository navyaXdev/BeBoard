export interface BoardBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export type BoardPresetId = 'small' | 'medium' | 'large' | 'wall';

export type BoardType = 'chalkboard' | 'whiteboard';

export const DEFAULT_BOARD_TYPE: BoardType = 'chalkboard';

export interface BoardTypeOption {
  id: BoardType;
  label: string;
  subtitle: string;
  swatchBg: string;
  swatchBorder: string;
  gridHintColor: string;
}

export const BOARD_TYPE_OPTIONS: BoardTypeOption[] = [
  {
    id: 'chalkboard',
    label: 'Green Chalkboard',
    subtitle: 'Green matte slate',
    swatchBg: '#152D23',
    swatchBorder: '#4B3120',
    gridHintColor: 'rgba(184, 238, 212, 0.35)',
  },
  {
    id: 'whiteboard',
    label: 'White Magnetic Board',
    subtitle: 'White magnetic steel',
    swatchBg: '#F1F3F2',
    swatchBorder: '#9AA3AB',
    gridHintColor: 'rgba(71, 96, 122, 0.25)',
  },
];

export function sanitizeBoardType(value: unknown): BoardType {
  return value === 'whiteboard' ? 'whiteboard' : DEFAULT_BOARD_TYPE;
}

export interface BoardPreset {
  id: BoardPresetId;
  label: string;
  width: number;
  height: number;
  subtitle: string;
}

export type HandleId = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export type CameraCommand = 'reset' | 'fit' | 'zoomIn' | 'zoomOut' | null;

export interface CameraFocusTarget {
  x: number;
  y: number;
  z: number;
  nonce: number;
}

export const MIN_BOARD_WIDTH = 8;
export const MAX_BOARD_WIDTH = 60;
export const MIN_BOARD_HEIGHT = 5;
export const MAX_BOARD_HEIGHT = 40;
export const SNAP_UNIT = 1;

export const DEFAULT_BOUNDS: BoardBounds = {
  left: -8,
  right: 8,
  top: 4.5,
  bottom: -4.5,
};

// Physical 3D dimensions in world units (1 unit ≈ 15cm / 6in scale feel)
export const BOARD_DEPTH = 0.26;
export const FRAME_WIDTH = 0.36;
export const FRAME_DEPTH = 0.42;
export const FRAME_OVERLAP = 0.05;
export const WALL_GAP = 0.16;

export const BOARD_PRESETS: BoardPreset[] = [
  { id: 'small', label: 'Small', width: 12, height: 7, subtitle: 'Desk Brief' },
  { id: 'medium', label: 'Medium', width: 16, height: 9, subtitle: 'Standard' },
  { id: 'large', label: 'Large', width: 24, height: 14, subtitle: 'Case Room' },
  { id: 'wall', label: 'Wall', width: 40, height: 24, subtitle: 'Command Wall' },
];

export function getBoardDimensions(bounds: BoardBounds) {
  const width = Math.round((bounds.right - bounds.left) * 1000) / 1000;
  const height = Math.round((bounds.top - bounds.bottom) * 1000) / 1000;
  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;
  return { width, height, centerX, centerY };
}

export function boundsEqual(a: BoardBounds, b: BoardBounds): boolean {
  return (
    Math.abs(a.left - b.left) < 1e-4 &&
    Math.abs(a.right - b.right) < 1e-4 &&
    Math.abs(a.top - b.top) < 1e-4 &&
    Math.abs(a.bottom - b.bottom) < 1e-4
  );
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
