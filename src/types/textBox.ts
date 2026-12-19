import {
  BOARD_FRONT_Z,
  type NoteBlock,
  type NoteBlockType,
} from './note';

export type TextBoxBlockType = NoteBlockType;
export type TextBoxBlock = NoteBlock;

export type TextBoxFontFamily =
  | 'barlow-condensed'
  | 'caveat'
  | 'oswald'
  | 'permanent-marker'
  | 'ibm-plex-mono';

export type TextBoxAlign = 'left' | 'center' | 'right';
export type TextBoxBorderStyle = 'none' | 'solid' | 'dashed';
export type TextBoxSizePreset = 's' | 'm' | 'l' | 'xl';

export type TextBoxTextStyle =
  | 'normal'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'subtitle'
  | 'paragraph'
  | 'small'
  | 'caption';

export interface TextBoxStyleOption {
  id: TextBoxTextStyle;
  label: string;
  shortLabel: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  lineHeight: number;
}

export const TEXTBOX_TEXT_STYLES: ReadonlyArray<TextBoxStyleOption> = [
  { id: 'normal', label: 'Normal Text', shortLabel: 'Normal', fontSize: 0.30, bold: false, italic: false, lineHeight: 1.28 },
  { id: 'h1', label: 'Heading 1', shortLabel: 'H1', fontSize: 0.60, bold: true, italic: false, lineHeight: 1.15 },
  { id: 'h2', label: 'Heading 2', shortLabel: 'H2', fontSize: 0.475, bold: true, italic: false, lineHeight: 1.18 },
  { id: 'h3', label: 'Heading 3', shortLabel: 'H3', fontSize: 0.40, bold: true, italic: false, lineHeight: 1.20 },
  { id: 'h4', label: 'Heading 4', shortLabel: 'H4', fontSize: 0.35, bold: true, italic: false, lineHeight: 1.22 },
  { id: 'h5', label: 'Heading 5', shortLabel: 'H5', fontSize: 0.30, bold: true, italic: false, lineHeight: 1.25 },
  { id: 'h6', label: 'Heading 6', shortLabel: 'H6', fontSize: 0.25, bold: true, italic: false, lineHeight: 1.26 },
  { id: 'subtitle', label: 'Subtitle', shortLabel: 'Subtitle', fontSize: 0.35, bold: false, italic: true, lineHeight: 1.25 },
  { id: 'paragraph', label: 'Paragraph', shortLabel: 'Paragraph', fontSize: 0.30, bold: false, italic: false, lineHeight: 1.38 },
  { id: 'small', label: 'Small Text', shortLabel: 'Small', fontSize: 0.225, bold: false, italic: false, lineHeight: 1.30 },
  { id: 'caption', label: 'Caption', shortLabel: 'Caption', fontSize: 0.175, bold: false, italic: true, lineHeight: 1.25 },
];

export interface TextBoxFontOption {
  id: TextBoxFontFamily;
  label: string;
  cssFamily: string;
  weight: string;
  normalWeight: string;
  boldWeight: string;
  supportsBold: boolean;
  supportsItalic: boolean;
}

export const TEXTBOX_FONT_OPTIONS: ReadonlyArray<TextBoxFontOption> = [
  {
    id: 'barlow-condensed',
    label: 'Barlow',
    cssFamily: "'Barlow Condensed', system-ui, sans-serif",
    weight: '400',
    normalWeight: '400',
    boldWeight: '700',
    supportsBold: true,
    supportsItalic: true,
  },
  {
    id: 'caveat',
    label: 'Caveat',
    cssFamily: "'Caveat', cursive",
    weight: '400',
    normalWeight: '400',
    boldWeight: '700',
    supportsBold: true,
    supportsItalic: false,
  },
  {
    id: 'oswald',
    label: 'Oswald',
    cssFamily: "'Oswald', Impact, sans-serif",
    weight: '600',
    normalWeight: '600',
    boldWeight: '700',
    supportsBold: true,
    supportsItalic: false,
  },
  {
    id: 'permanent-marker',
    label: 'Marker',
    cssFamily: "'Permanent Marker', cursive",
    weight: '400',
    normalWeight: '400',
    boldWeight: '400',
    supportsBold: false,
    supportsItalic: false,
  },
  {
    id: 'ibm-plex-mono',
    label: 'Mono',
    cssFamily: "'IBM Plex Mono', monospace",
    weight: '400',
    normalWeight: '400',
    boldWeight: '700',
    supportsBold: true,
    supportsItalic: true,
  },
];

export const DEFAULT_TEXTBOX_FONT_FAMILY: TextBoxFontFamily = 'barlow-condensed';
export const DEFAULT_TEXTBOX_TEXT_STYLE: TextBoxTextStyle = 'normal';
export const DEFAULT_TEXTBOX_ALIGN: TextBoxAlign = 'left';
export const DEFAULT_TEXTBOX_BORDER_STYLE: TextBoxBorderStyle = 'none';
export const TEXTBOX_DEFAULT_BORDER_COLOR = '#F2F0E6';

export const TEXTBOX_DISPLAY_SIZE_SCALE = 80;
export const TEXTBOX_DISPLAY_SIZE_MIN = 8;
export const TEXTBOX_DISPLAY_SIZE_MAX = 96;
export const TEXTBOX_FONT_SIZE_MIN = TEXTBOX_DISPLAY_SIZE_MIN / TEXTBOX_DISPLAY_SIZE_SCALE; // 0.10u
export const TEXTBOX_FONT_SIZE_MAX = TEXTBOX_DISPLAY_SIZE_MAX / TEXTBOX_DISPLAY_SIZE_SCALE; // 1.20u
export const TEXTBOX_DEFAULT_FONT_SIZE = 0.30; // 24 display size

export function worldFontSizeToDisplaySize(worldSize: number): number {
  if (!Number.isFinite(worldSize)) return 24;
  return Math.max(
    TEXTBOX_DISPLAY_SIZE_MIN,
    Math.min(TEXTBOX_DISPLAY_SIZE_MAX, Math.round(worldSize * TEXTBOX_DISPLAY_SIZE_SCALE))
  );
}

export function displaySizeToWorldFontSize(displaySize: number): number {
  if (!Number.isFinite(displaySize)) return TEXTBOX_DEFAULT_FONT_SIZE;
  const clampedDisplay = Math.max(
    TEXTBOX_DISPLAY_SIZE_MIN,
    Math.min(TEXTBOX_DISPLAY_SIZE_MAX, displaySize)
  );
  return Math.round((clampedDisplay / TEXTBOX_DISPLAY_SIZE_SCALE) * 10000) / 10000;
}

export function clampWorldFontSize(worldSize: number): number {
  if (!Number.isFinite(worldSize)) return TEXTBOX_DEFAULT_FONT_SIZE;
  return Math.max(
    TEXTBOX_FONT_SIZE_MIN,
    Math.min(TEXTBOX_FONT_SIZE_MAX, Math.round(worldSize * 10000) / 10000)
  );
}

export const TEXTBOX_SIZE_PRESETS: ReadonlyArray<{
  id: TextBoxSizePreset;
  label: string;
  fontSize: number;
}> = [
  { id: 's', label: 'S', fontSize: 0.225 },
  { id: 'm', label: 'M', fontSize: 0.30 },
  { id: 'l', label: 'L', fontSize: 0.425 },
  { id: 'xl', label: 'XL', fontSize: 0.575 },
];

export interface TextBoxFormatRun {
  start: number;
  end: number;
  color?: string;
  fontFamily?: TextBoxFontFamily;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSize?: number;
  textStyle?: TextBoxTextStyle;
}

export interface BoardTextBox {
  id: string;
  text: string;
  /** Fixed world X position on the board (does not move when board edges resize) */
  x: number;
  /** Fixed world Y position on the board (does not move when board edges resize) */
  y: number;
  width: number;
  height: number;
  color: string;
  fontFamily: TextBoxFontFamily;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  textStyle: TextBoxTextStyle;
  align: TextBoxAlign;
  /** One block entry per logical line (`text.split('\n')`) */
  blocks: TextBoxBlock[];
  /** `null` means transparent (default) */
  backgroundColor: string | null;
  borderStyle: TextBoxBorderStyle;
  borderColor: string;
  /** `null` means no glyph outline (default) */
  textStrokeColor: string | null;
  runs: TextBoxFormatRun[];
  /** Default font height in world units */
  fontSize: number;
  zIndex: number;
  createdAt: number;
}

export const TEXTBOX_STORAGE_KEY = 'beboard.textboxes.v1';
export const TEXTBOX_DEFAULT_COLOR = '#F2F0E6';
export const TEXTBOX_LINE_HEIGHT_MULTIPLIER = 1.28;
export const TEXTBOX_MIN_WIDTH = 0.85;
export const TEXTBOX_MAX_WIDTH = 9.0;
export const TEXTBOX_MIN_HEIGHT = 0.40;
export const TEXTBOX_MAX_HEIGHT = 8.0;
export const MAX_TEXTBOX_CHARS = 500;
export const MAX_TEXTBOX_LINES = 20;
export const MAX_TEXTBOXES = 150;
export const MAX_TEXTBOX_HISTORY = 50;

export const TEXTBOX_COLOR_PRESETS: ReadonlyArray<{
  id: string;
  hex: string;
  label: string;
}> = [
  { id: 'chalk-white', hex: '#F2F0E6', label: 'Chalk White' },
  { id: 'chalk-yellow', hex: '#F6D860', label: 'Yellow' },
  { id: 'chalk-pink', hex: '#F29DB8', label: 'Pink' },
  { id: 'chalk-sky', hex: '#8EC9F2', label: 'Sky' },
  { id: 'chalk-orange', hex: '#F2A65A', label: 'Orange' },
  { id: 'chalk-mint', hex: '#A8E0B0', label: 'Mint' },
  { id: 'dark-ink', hex: '#2B2118', label: 'Dark Ink' },
];

export const TEXTBOX_BG_PRESETS: ReadonlyArray<{
  id: string;
  hex: string | null;
  label: string;
}> = [
  { id: 'bg-none', hex: null, label: 'Transparent' },
  { id: 'bg-charcoal', hex: '#1A241E', label: 'Board Charcoal' },
  { id: 'bg-manila', hex: '#D8C49A', label: 'Aged Manila' },
  { id: 'bg-cream', hex: '#EFE3C7', label: 'Cream Card' },
  { id: 'bg-navy', hex: '#1F2A38', label: 'Case Navy' },
  { id: 'bg-crimson', hex: '#5A231E', label: 'Case Crimson' },
];

export const TEXTBOX_BORDER_COLOR_PRESETS: ReadonlyArray<{
  id: string;
  hex: string;
  label: string;
}> = [
  { id: 'bd-chalk', hex: '#F2F0E6', label: 'Chalk' },
  { id: 'bd-brass', hex: '#C9A46A', label: 'Brass' },
  { id: 'bd-ink', hex: '#2B2118', label: 'Dark Ink' },
  { id: 'bd-red', hex: '#C84B3C', label: 'Evidence Red' },
  { id: 'bd-sky', hex: '#8EC9F2', label: 'Sky' },
  { id: 'bd-gold', hex: '#F6D860', label: 'Gold' },
];

export const TEXTBOX_STROKE_PRESETS: ReadonlyArray<{
  id: string;
  hex: string | null;
  label: string;
}> = [
  { id: 'stroke-none', hex: null, label: 'No Text Border' },
  { id: 'stroke-ink', hex: '#1B1612', label: 'Dark Ink Outline' },
  { id: 'stroke-chalk', hex: '#F2F0E6', label: 'Chalk Outline' },
  { id: 'stroke-brass', hex: '#C9A46A', label: 'Brass Outline' },
];

/**
 * Flush above board (0.001) & grid (0.004), behind notes/photos/documents (0.018+).
 */
export const TEXTBOX_SURFACE_Z = BOARD_FRONT_Z + 0.008;
export const TEXTBOX_FONT_CSS = TEXTBOX_FONT_OPTIONS[0].cssFamily;
export const TEXTBOX_FONT_WEIGHT = TEXTBOX_FONT_OPTIONS[0].weight;

export function isValidTextBoxFontFamily(val: unknown): val is TextBoxFontFamily {
  return (
    val === 'barlow-condensed' ||
    val === 'caveat' ||
    val === 'oswald' ||
    val === 'permanent-marker' ||
    val === 'ibm-plex-mono'
  );
}

export function isValidTextBoxTextStyle(val: unknown): val is TextBoxTextStyle {
  return TEXTBOX_TEXT_STYLES.some((s) => s.id === val);
}

export function isValidTextBoxAlign(val: unknown): val is TextBoxAlign {
  return val === 'left' || val === 'center' || val === 'right';
}

export function isValidTextBoxBorderStyle(val: unknown): val is TextBoxBorderStyle {
  return val === 'none' || val === 'solid' || val === 'dashed';
}

export function getTextBoxFontOption(family: TextBoxFontFamily): TextBoxFontOption {
  return (
    TEXTBOX_FONT_OPTIONS.find((f) => f.id === family) ?? TEXTBOX_FONT_OPTIONS[0]
  );
}

export function getTextBoxStyleOption(styleId: TextBoxTextStyle): TextBoxStyleOption {
  return (
    TEXTBOX_TEXT_STYLES.find((s) => s.id === styleId) ?? TEXTBOX_TEXT_STYLES[0]
  );
}

/**
 * Resolves actual font weight & style matching bundled `@fontsource` files (never faking italic/bold).
 */
export function resolveTextBoxFontFace(
  family: TextBoxFontFamily,
  bold: boolean,
  italic: boolean
): {
  cssFamily: string;
  weight: string;
  style: 'normal' | 'italic';
  effectiveBold: boolean;
  effectiveItalic: boolean;
} {
  const opt = getTextBoxFontOption(family);
  const effectiveBold = Boolean(bold && opt.supportsBold);
  const effectiveItalic = Boolean(italic && opt.supportsItalic);
  return {
    cssFamily: opt.cssFamily,
    weight: effectiveBold ? opt.boldWeight : opt.normalWeight,
    style: effectiveItalic ? 'italic' : 'normal',
    effectiveBold,
    effectiveItalic,
  };
}
