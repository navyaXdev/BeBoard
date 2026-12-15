export type NoteColor = 'yellow' | 'pink' | 'orange' | 'white' | 'blue';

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
}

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

export const NOTE_WIDTH = 2.4;
export const NOTE_HEIGHT = 2.4;
/** Clearance inside the outer board bounds to account for frame overlap + slight tilt */
export const NOTE_BOARD_MARGIN = 0.22;
export const MAX_NOTE_CHARS = 280;
export const BOARD_FRONT_Z = 0.001;
