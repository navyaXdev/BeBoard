import type { AppTheme } from '../../types/theme';

export interface EnvironmentPalette {
  readonly theme: AppTheme;
  readonly backgroundHex: string;
  // Wall & shell
  readonly mainWallBaseHex: string;
  readonly mainWallMidHex: string;
  readonly mainWallCornerHex: string;
  readonly sideWallBaseHex: string;
  readonly sideWallCornerHex: string;
  readonly ceilingBaseHex: string;
  readonly ceilingEdgeHex: string;
  readonly wallGrainStrength: number;
  // Floor & rug
  readonly floorBaseHex: string;
  readonly floorSeamHex: string;
  readonly floorGrainHex: string;
  readonly rugBaseHex: string;
  readonly rugBorderHex: string;
  readonly rugAccentHex: string;
  // Wood (wainscoting, desk, chair, bookshelf, door, beams, ledge, frames)
  readonly woodBaseHex: string;
  readonly woodGrainHex: string;
  readonly woodDarkHex: string;
  readonly woodTintHex: string;
  readonly beamHex: string;
  readonly doorHex: string;
  readonly chairLeatherHex: string;
  // Steel & hardware
  readonly cabinetSteelHex: string;
  readonly cabinetDarkHex: string;
  readonly brassHex: string;
  readonly chromeHex: string;
  readonly clockFaceHex: string;
  readonly clockHandHex: string;
  // Window & lighting decals
  readonly windowSkyTopHex: string;
  readonly windowSkyBottomHex: string;
  readonly windowBuildingHex: string;
  readonly windowGlowHex: string;
  readonly blindsHex: string;
  readonly windowStripeHex: string;
  readonly windowStripeOpacity: number;
  readonly pendantPoolHex: string;
  readonly pendantPoolOpacity: number;
  readonly pendantConeOpacity: number;
  readonly pendantShadeHex: string;
  readonly pendantBulbHex: string;
  readonly bankerShadeHex: string;
  readonly bankerGlowHex: string;
  readonly bankerGlowOpacity: number;
  readonly windowGlowOpacity: number;
  // Map & props
  readonly mapBaseHex: string;
  readonly mapWaterHex: string;
  readonly mapRoadHex: string;
  readonly mapBlockHex: string;
  readonly mapStringHex: string;
  readonly mapCardColors: readonly string[];
  readonly folderColors: readonly string[];
  readonly paperHex: string;
  readonly boxCardboardHex: string;
  readonly boxTapeHex: string;
  readonly phoneHex: string;
  readonly mugHex: string;
  readonly coatHex: string;
  readonly hatHex: string;
  readonly bookPalette: readonly string[];
  readonly archiveBoxPalette: readonly string[];
  readonly shadowOpacity: number;
}

/**
 * Task 05 v2 — Detective Case Room Palettes.
 * Strictly keyed by UI theme (`dark` | `light`), never by board surface.
 * - Dark: moody night-time noir with warm amber lamps vs cool blue window light.
 * - Light: soft warm daytime office; walls (#8E8A7E / #9A9589) remain clearly
 *   darker than the whiteboard surface (#EFF1F2) so frame & board read immediately.
 */
const DARK_PALETTE: Readonly<EnvironmentPalette> = Object.freeze({
  theme: 'dark',
  backgroundHex: '#0b0e0d',
  mainWallBaseHex: '#2c3632',
  mainWallMidHex: '#1f2724',
  mainWallCornerHex: '#111614',
  sideWallBaseHex: '#222a27',
  sideWallCornerHex: '#0f1312',
  ceilingBaseHex: '#252928',
  ceilingEdgeHex: '#151817',
  wallGrainStrength: 0.036,
  floorBaseHex: '#3c2a1d',
  floorSeamHex: '#18100a',
  floorGrainHex: '#271a11',
  rugBaseHex: '#463229',
  rugBorderHex: '#63483a',
  rugAccentHex: '#2f3c37',
  woodBaseHex: '#63442e',
  woodGrainHex: '#3d281a',
  woodDarkHex: '#412c1d',
  woodTintHex: '#f5ebdf',
  beamHex: '#342419',
  doorHex: '#4a3324',
  chairLeatherHex: '#523024',
  cabinetSteelHex: '#2b3234',
  cabinetDarkHex: '#1c2123',
  brassHex: '#a5844d',
  chromeHex: '#6c7378',
  clockFaceHex: '#bfb6a2',
  clockHandHex: '#1e1b18',
  windowSkyTopHex: '#0c1626',
  windowSkyBottomHex: '#1d324d',
  windowBuildingHex: '#0a1019',
  windowGlowHex: '#6b95c4',
  blindsHex: '#2b3136',
  windowStripeHex: '#5d84b3',
  windowStripeOpacity: 0.19,
  pendantPoolHex: '#f5b96d',
  pendantPoolOpacity: 0.28,
  pendantConeOpacity: 0.14,
  pendantShadeHex: '#25302c',
  pendantBulbHex: '#ffe3b0',
  bankerShadeHex: '#1f5e42',
  bankerGlowHex: '#ffb95c',
  bankerGlowOpacity: 0.34,
  windowGlowOpacity: 0.18,
  mapBaseHex: '#5e5648',
  mapWaterHex: '#38464d',
  mapRoadHex: '#3c362c',
  mapBlockHex: '#4e473b',
  mapStringHex: '#8d2f28',
  mapCardColors: Object.freeze(['#9e9178', '#837660', '#a99e87']),
  folderColors: Object.freeze(['#9c8055', '#876c47', '#b1966a']),
  paperHex: '#bfb6a3',
  boxCardboardHex: '#5c4835',
  boxTapeHex: '#857158',
  phoneHex: '#1a1b1d',
  mugHex: '#8d8576',
  coatHex: '#3a342e',
  hatHex: '#272320',
  bookPalette: Object.freeze([
    '#522f27',
    '#283c34',
    '#2e3447',
    '#5b4b32',
    '#443038',
    '#343d32',
    '#66432b',
  ]),
  archiveBoxPalette: Object.freeze(['#75634b', '#63533f', '#806e56']),
  shadowOpacity: 0.68,
});

const LIGHT_PALETTE: Readonly<EnvironmentPalette> = Object.freeze({
  theme: 'light',
  backgroundHex: '#6c685f',
  mainWallBaseHex: '#a19d90',
  mainWallMidHex: '#8f8b7e',
  mainWallCornerHex: '#706c62',
  sideWallBaseHex: '#949084',
  sideWallCornerHex: '#716d64',
  ceilingBaseHex: '#beb8ab',
  ceilingEdgeHex: '#9d978a',
  wallGrainStrength: 0.028,
  floorBaseHex: '#8d6f53',
  floorSeamHex: '#57402c',
  floorGrainHex: '#6e533b',
  rugBaseHex: '#765f50',
  rugBorderHex: '#967c66',
  rugAccentHex: '#526860',
  woodBaseHex: '#9a7452',
  woodGrainHex: '#6e5037',
  woodDarkHex: '#78593e',
  woodTintHex: '#fff9f0',
  beamHex: '#6f5139',
  doorHex: '#846146',
  chairLeatherHex: '#704433',
  cabinetSteelHex: '#555d60',
  cabinetDarkHex: '#3d4447',
  brassHex: '#b28f4e',
  chromeHex: '#959ca1',
  clockFaceHex: '#ddd6c5',
  clockHandHex: '#25211d',
  windowSkyTopHex: '#9ab6cf',
  windowSkyBottomHex: '#dce4ea',
  windowBuildingHex: '#7e8f9e',
  windowGlowHex: '#f5ecd8',
  blindsHex: '#c6bfb2',
  windowStripeHex: '#fff3d6',
  windowStripeOpacity: 0.24,
  pendantPoolHex: '#ffe6bd',
  pendantPoolOpacity: 0.14,
  pendantConeOpacity: 0.0,
  pendantShadeHex: '#394641',
  pendantBulbHex: '#e6e0d2',
  bankerShadeHex: '#2b7352',
  bankerGlowHex: '#ffdfa3',
  bankerGlowOpacity: 0.08,
  windowGlowOpacity: 0.12,
  mapBaseHex: '#bfb59e',
  mapWaterHex: '#8fa3ac',
  mapRoadHex: '#7a7161',
  mapBlockHex: '#aba08b',
  mapStringHex: '#a3362c',
  mapCardColors: Object.freeze(['#d7ccb4', '#c5b89d', '#e0d6c2']),
  folderColors: Object.freeze(['#c5a46d', '#b4925e', '#d2b47f']),
  paperHex: '#e4ddd0',
  boxCardboardHex: '#9d7f5f',
  boxTapeHex: '#c8b69a',
  phoneHex: '#2d2f33',
  mugHex: '#c9c1b2',
  coatHex: '#6b6052',
  hatHex: '#4a4239',
  bookPalette: Object.freeze([
    '#7c4338',
    '#3e5e51',
    '#414b66',
    '#876d44',
    '#684a56',
    '#4e5c4a',
    '#8d5b3a',
  ]),
  archiveBoxPalette: Object.freeze(['#b59e7f', '#a18c6e', '#c0a98a']),
  shadowOpacity: 0.42,
});

export function getEnvironmentPalette(theme: AppTheme): EnvironmentPalette {
  return theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
}
