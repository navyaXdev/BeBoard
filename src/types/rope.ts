export type ConnectableKind = 'note' | 'photo' | 'document';

export type RopeColor = 'red' | 'black' | 'blue' | 'green' | 'yellow' | 'white';
export type RopeThickness = 'thin' | 'medium' | 'thick';
export type RopeSlack = 'slack' | 'taut';

export interface Rope {
  id: string;
  fromKind: ConnectableKind;
  fromId: string;
  toKind: ConnectableKind;
  toId: string;
  color: RopeColor;
  thickness: RopeThickness;
  slack: RopeSlack;
  label: string;
  createdAt: number;
}

export interface RopeEndpointRef {
  kind: ConnectableKind;
  id: string;
}

export type RopeUpdatePatch = Partial<
  Pick<Rope, 'color' | 'thickness' | 'slack' | 'label'>
>;

export const ROPES_STORAGE_KEY = 'beboard.ropes.v1';
export const MAX_ROPES = 150;
export const MAX_ROPE_LABEL_CHARS = 30;

export const ROPE_DEFAULT_COLOR: RopeColor = 'red';
export const ROPE_DEFAULT_THICKNESS: RopeThickness = 'medium';
export const ROPE_DEFAULT_SLACK: RopeSlack = 'slack';

export interface RopeColorConfig {
  id: RopeColor;
  label: string;
  hex: string;
  strandHex: string;
}

export const ROPE_COLORS: Record<RopeColor, RopeColorConfig> = {
  red: { id: 'red', label: 'Red', hex: '#B3261E', strandHex: '#8E1B15' },
  black: { id: 'black', label: 'Black', hex: '#231F1D', strandHex: '#0F0D0C' },
  blue: { id: 'blue', label: 'Blue', hex: '#1F4E9C', strandHex: '#153770' },
  green: { id: 'green', label: 'Green', hex: '#266A3E', strandHex: '#1A4B2B' },
  yellow: { id: 'yellow', label: 'Yellow', hex: '#D19A22', strandHex: '#A67814' },
  white: { id: 'white', label: 'White', hex: '#EDE8DC', strandHex: '#CFC7B4' },
};

export const ROPE_COLOR_ORDER: RopeColor[] = [
  'red',
  'black',
  'blue',
  'green',
  'yellow',
  'white',
];

export const ROPE_THICKNESS_RADIUS: Record<RopeThickness, number> = {
  thin: 0.016,
  medium: 0.026,
  thick: 0.040,
};

export const ROPE_THICKNESS_ORDER: RopeThickness[] = ['thin', 'medium', 'thick'];
export const ROPE_SLACK_ORDER: RopeSlack[] = ['slack', 'taut'];

export function isValidConnectableKind(value: unknown): value is ConnectableKind {
  return value === 'note' || value === 'photo' || value === 'document';
}

export function isValidRopeColor(value: unknown): value is RopeColor {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(ROPE_COLORS, value)
  );
}

export function isValidRopeThickness(value: unknown): value is RopeThickness {
  return value === 'thin' || value === 'medium' || value === 'thick';
}

export function isValidRopeSlack(value: unknown): value is RopeSlack {
  return value === 'slack' || value === 'taut';
}

export function clampRopeLabel(label: string): string {
  return label.replace(/[\r\n]+/g, ' ').slice(0, MAX_ROPE_LABEL_CHARS);
}
