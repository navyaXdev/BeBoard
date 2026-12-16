export const HUD_TOKENS = {
  screenMarginPx: 16,
  gapPx: 12,
  gapSmPx: 8,
  controlPx: 36,
  controlTouchPx: 44,
  fontMinPx: 12,
  radiusPx: 4,
  panelMinHeightPx: 160,
  desktopPanelWidthPx: 238,
  mobileBreakpointPx: 768,
  hintMinWidthPx: 640,
  fieldControlsDesktopMinWidthPx: 1366,
} as const;

export const HUD_COLOR_TOKENS = {
  paper: '#D8C49A',
  keyBg: '#EADBB8',
  ink: '#2B2118',
  inkSoft: '#5B4735',
  red: '#8E2F25',
  activeBg: '#2B2118',
  activeFg: '#EADBB8',
  focusRing: '#2B2118',
  divider: '#8A6F4D',
} as const;

export function isCoarsePointerDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export function getResolvedHudControlSizePx(): number {
  return isCoarsePointerDevice()
    ? HUD_TOKENS.controlTouchPx
    : HUD_TOKENS.controlPx;
}
