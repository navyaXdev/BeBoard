import { DEFAULT_TEXT_COLOR } from '../utils/noteColors';
import type { ColorRun } from '../utils/noteRuns';

export type { ColorRun };

export type NoteColor = 'yellow' | 'pink' | 'orange' | 'white' | 'blue';
export type NoteTextSize = 's' | 'm' | 'l' | 'xl' | 'auto';
export type NoteFontFamily =
  | 'caveat'
  | 'permanent-marker'
  | 'barlow-condensed'
  | 'ibm-plex-mono';
export type NoteTextColor = string;
export type NoteAlign = 'left' | 'center' | 'right';
export type NoteSize = 'small' | 'medium' | 'large';
export type NoteBlockType = 'text' | 'bullet' | 'number' | 'check';

export interface NoteBlock {
  type: NoteBlockType;
  checked: boolean;
}

export interface StickyNote {
  id: string;
  text: string;
  color: NoteColor;
  /** Fixed world X position on the board (does not shift when board edges resize) */
  x: number;
  /** Fixed world Y position on the board (does not shift when board edges resize) */
  y: number;
  /** Random creation tilt in radians, between -3deg and +3deg */
  rotation: number;
  zIndex: number;
  createdAt: number;

  // Per-note formatting & size options
  textSize: NoteTextSize;
  fontFamily: NoteFontFamily;
  bold: boolean;
  italic: boolean;
  textColor: NoteTextColor;
  runs: ColorRun[];
  blocks: NoteBlock[];
  align: NoteAlign;
  noteSize: NoteSize;
}

export type StickyNoteUpdatePatch = Partial<
  Pick<
    StickyNote,
    | 'text'
    | 'color'
    | 'textSize'
    | 'fontFamily'
    | 'bold'
    | 'italic'
    | 'textColor'
    | 'runs'
    | 'blocks'
    | 'align'
    | 'noteSize'
  >
>;

export interface NotePaletteStyle {
  id: NoteColor;
  label: string;
  paper: string;
  paperTop: string;
  ink: string;
  pin: string;
}

export const NOTE_PALETTE: Record<NoteColor, NotePaletteStyle> = {
  yellow: {
    id: 'yellow',
    label: 'Yellow',
    paper: '#F4DF7D',
    paperTop: '#EBD162',
    ink: '#2B2118',
    pin: '#8E2F25',
  },
  pink: {
    id: 'pink',
    label: 'Pink',
    paper: '#F2B5BE',
    paperTop: '#E59CA8',
    ink: '#2B2118',
    pin: '#8E2F25',
  },
  orange: {
    id: 'orange',
    label: 'Orange',
    paper: '#F5BC7A',
    paperTop: '#E8A55C',
    ink: '#2B2118',
    pin: '#2B2118',
  },
  white: {
    id: 'white',
    label: 'White',
    paper: '#F3EFE4',
    paperTop: '#E6E0D0',
    ink: '#2B2118',
    pin: '#8E2F25',
  },
  blue: {
    id: 'blue',
    label: 'Light Blue',
    paper: '#B9DAF0',
    paperTop: '#9ECAE7',
    ink: '#1E2730',
    pin: '#8E2F25',
  },
};

export const NOTE_COLOR_ORDER: NoteColor[] = [
  'yellow',
  'pink',
  'orange',
  'white',
  'blue',
];

export interface NoteFontConfig {
  id: NoteFontFamily;
  label: string;
  shortLabel: string;
  cssFamily: string;
  loadFamily: string;
  supportsBold: boolean;
  supportsItalic: boolean;
  normalWeight: number;
  boldWeight: number;
}

export const NOTE_FONTS: Record<NoteFontFamily, NoteFontConfig> = {
  caveat: {
    id: 'caveat',
    label: 'Caveat',
    shortLabel: 'Caveat',
    cssFamily: '"Caveat", cursive, sans-serif',
    loadFamily: 'Caveat',
    supportsBold: true,
    supportsItalic: false,
    normalWeight: 400,
    boldWeight: 700,
  },
  'permanent-marker': {
    id: 'permanent-marker',
    label: 'Permanent Marker',
    shortLabel: 'Marker',
    cssFamily: '"Permanent Marker", Impact, sans-serif',
    loadFamily: 'Permanent Marker',
    supportsBold: false,
    supportsItalic: false,
    normalWeight: 400,
    boldWeight: 400,
  },
  'barlow-condensed': {
    id: 'barlow-condensed',
    label: 'Barlow Condensed',
    shortLabel: 'Barlow',
    cssFamily: '"Barlow Condensed", Arial Narrow, sans-serif',
    loadFamily: 'Barlow Condensed',
    supportsBold: true,
    supportsItalic: true,
    normalWeight: 400,
    boldWeight: 700,
  },
  'ibm-plex-mono': {
    id: 'ibm-plex-mono',
    label: 'IBM Plex Mono',
    shortLabel: 'Mono',
    cssFamily: '"IBM Plex Mono", monospace',
    loadFamily: 'IBM Plex Mono',
    supportsBold: true,
    supportsItalic: true,
    normalWeight: 400,
    boldWeight: 700,
  },
};

export const NOTE_FONT_ORDER: NoteFontFamily[] = [
  'caveat',
  'permanent-marker',
  'barlow-condensed',
  'ibm-plex-mono',
];

export const NOTE_TEXT_SIZES: Array<{ id: NoteTextSize; label: string }> = [
  { id: 's', label: 'S' },
  { id: 'm', label: 'M' },
  { id: 'l', label: 'L' },
  { id: 'xl', label: 'XL' },
  { id: 'auto', label: 'Auto' },
];

export const NOTE_ALIGN_ORDER: NoteAlign[] = ['left', 'center', 'right'];

export const NOTE_SIZE_DIMENSIONS: Record<
  NoteSize,
  { id: NoteSize; label: string; shortLabel: string; width: number; height: number }
> = {
  small: { id: 'small', label: 'Small', shortLabel: 'S', width: 1.8, height: 1.8 },
  medium: { id: 'medium', label: 'Medium', shortLabel: 'M', width: 2.4, height: 2.4 },
  large: { id: 'large', label: 'Large', shortLabel: 'L', width: 3.2, height: 3.2 },
};

export const NOTE_SIZE_ORDER: NoteSize[] = ['small', 'medium', 'large'];

export const DEFAULT_NOTE_FORMAT = {
  textSize: 'auto' as NoteTextSize,
  fontFamily: 'caveat' as NoteFontFamily,
  bold: false,
  italic: false,
  textColor: DEFAULT_TEXT_COLOR,
  runs: [] as ColorRun[],
  blocks: [{ type: 'text', checked: false }] as NoteBlock[],
  align: 'left' as NoteAlign,
  noteSize: 'medium' as NoteSize,
};

/** Defaults applied only when creating brand-new notes (never alters existing saved notes). */
export const NEW_NOTE_FORMAT = {
  ...DEFAULT_NOTE_FORMAT,
  bold: true,
  noteSize: 'large' as NoteSize,
};

// Medium defaults preserved for backwards compatibility
export const NOTE_WIDTH = NOTE_SIZE_DIMENSIONS.medium.width;
export const NOTE_HEIGHT = NOTE_SIZE_DIMENSIONS.medium.height;

/** Clearance inside the outer board bounds to account for frame overlap + slight tilt */
export const NOTE_BOARD_MARGIN = 0.22;
export const MAX_NOTE_CHARS = 280;
export const MAX_NOTE_LINES = 12;
export const BOARD_FRONT_Z = 0.001;

export function getNoteDimensions(noteSize: NoteSize = 'medium'): {
  width: number;
  height: number;
} {
  return NOTE_SIZE_DIMENSIONS[noteSize] ?? NOTE_SIZE_DIMENSIONS.medium;
}

export function getEffectiveFontStyle(
  fontFamily: NoteFontFamily,
  bold: boolean,
  italic: boolean
): {
  effectiveBold: boolean;
  effectiveItalic: boolean;
  weight: number;
  style: 'normal' | 'italic';
} {
  const cfg = NOTE_FONTS[fontFamily] ?? NOTE_FONTS.caveat;
  const effectiveBold = cfg.supportsBold && bold;
  const effectiveItalic = cfg.supportsItalic && italic;
  return {
    effectiveBold,
    effectiveItalic,
    weight: effectiveBold ? cfg.boldWeight : cfg.normalWeight,
    style: effectiveItalic ? 'italic' : 'normal',
  };
}
