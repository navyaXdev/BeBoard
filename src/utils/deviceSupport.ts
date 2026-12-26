export type DeviceCategory = 'desktop' | 'tablet' | 'mobile' | 'unknown';

export interface DeviceClassification {
  category: DeviceCategory;
  isSupported: boolean;
  reason: string;
}

export interface DeviceProbeInput {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  screenWidth?: number;
  screenHeight?: number;
  /** Chromium User-Agent Client Hints (`navigator.userAgentData.mobile`) */
  uaDataMobile?: boolean;
  /** Chromium User-Agent Client Hints (`navigator.userAgentData.platform`) */
  uaDataPlatform?: string;
  /** `(pointer: coarse)` media query */
  coarsePointer?: boolean;
  /** `(any-pointer: fine)` media query */
  anyFinePointer?: boolean;
  /** `(any-hover: hover)` media query */
  anyHover?: boolean;
}

const PHONE_SHORT_SIDE_MAX_PX = 560;
const PHONE_LONG_SIDE_MAX_PX = 1050;

const EXPLICIT_PHONE_UA_RE =
  /\b(iPhone|iPod|Windows Phone|IEMobile|WPDesktop|BlackBerry|BB10|Opera Mini|webOS|Mobile Safari|Silk\/.*Mobile|Kindle\/.*Mobile|Symbian|Nokia)\b/i;
const EXPLICIT_PHONE_PLATFORM_RE = /^(iPhone|iPod|Windows Phone|BlackBerry)/i;
const EXPLICIT_IPAD_UA_RE = /\biPad\b/i;
const EXPLICIT_IPAD_PLATFORM_RE = /^iPad/i;
const ANDROID_RE = /\bAndroid\b/i;
const MOBILE_TOKEN_RE = /\bMobile\b/i;
const TABLET_HINT_RE =
  /\b(Tablet|PlayBook|Kindle|Silk|SM-T|SM-X|Nexus 7|Nexus 9|Nexus 10|KF[A-Z]{2,})\b/i;
const ARM_LINUX_PLATFORM_RE = /^Linux\s+(arm|aarch)/i;
const DESKTOP_OS_RE =
  /\b(Windows NT|Macintosh|MacIntel|Mac OS X|Linux x86_64|X11|CrOS|Win32|Win64)\b/i;

interface NavigatorUADataLike {
  mobile?: boolean;
  platform?: string;
}

/**
 * Classifies the current device into `desktop`, `tablet`, `mobile`, or `unknown`.
 *
 * Official BeBoard policy:
 * - Supported: desktop PCs, laptops, desktop browsers, tablets (iPad, Android tablets),
 *   and conservative fallback for `unknown` devices.
 * - Unsupported: confidently detected mobile phones.
 *
 * Strategy:
 * 1. Explicit iPad UA / platform remains supported as `tablet`.
 * 2. Explicit phone-only OS / browser tokens (`iPhone`, `iPod`, `Windows Phone`, etc.)
 *    classify as `mobile`.
 * 3. Chromium `userAgentData.mobile === true` classifies as `mobile` unless conflicting
 *    high-confidence desktop mouse/hover + large-screen desktop OS signals are present.
 * 4. Android UAs distinguish phones (`Mobile` token or phone-sized screen) from tablets.
 * 5. Phones in "Desktop site" mode are caught whenever reliable hardware signals remain
 *    exposed (`maxTouchPoints`, coarse-only pointer, no hover, and phone-sized physical screen).
 * 6. Viewport width / CSS breakpoints are never used alone, so resized desktop windows stay allowed.
 *
 * Known limitation:
 * Aggressive user-agent/client-hint spoofing or browser extensions that also falsify
 * `window.screen.*`, `navigator.platform`, `maxTouchPoints`, and pointer media queries
 * can make a mobile phone indistinguishable from a desktop device. No client-side script
 * can guarantee 100% detection in that scenario.
 */
export function classifyDevice(input: DeviceProbeInput): DeviceClassification {
  const ua = (input.userAgent ?? '').trim();
  const platform = (input.platform ?? '').trim();
  const maxTouchPoints = input.maxTouchPoints ?? 0;
  const uaDataPlatform = (input.uaDataPlatform ?? '').trim();
  const screenW = input.screenWidth ?? 0;
  const screenH = input.screenHeight ?? 0;
  const hasScreenMetrics = screenW > 0 && screenH > 0;
  const minScreen = hasScreenMetrics ? Math.min(screenW, screenH) : 0;
  const maxScreen = hasScreenMetrics ? Math.max(screenW, screenH) : 0;
  const hasPhoneSizedScreen =
    hasScreenMetrics &&
    minScreen < PHONE_SHORT_SIDE_MAX_PX &&
    maxScreen < PHONE_LONG_SIDE_MAX_PX;

  const isTouchOnlyCoarse =
    maxTouchPoints > 0 &&
    Boolean(input.coarsePointer) &&
    !input.anyFinePointer &&
    !input.anyHover;

  const hasDesktopPointer =
    !input.coarsePointer && Boolean(input.anyFinePointer) && Boolean(input.anyHover);

  // 1. Explicit iPad always remains supported as a tablet
  if (EXPLICIT_IPAD_UA_RE.test(ua) || EXPLICIT_IPAD_PLATFORM_RE.test(platform)) {
    return { category: 'tablet', isSupported: true, reason: 'explicit-ipad' };
  }

  // 2. Explicit iPhone / iPod / legacy mobile-phone OS signals
  if (EXPLICIT_PHONE_PLATFORM_RE.test(platform)) {
    return { category: 'mobile', isSupported: false, reason: 'explicit-phone-platform' };
  }
  if (EXPLICIT_PHONE_UA_RE.test(ua)) {
    return { category: 'mobile', isSupported: false, reason: 'explicit-phone-ua' };
  }

  // 3. Chromium User-Agent Client Hints: `mobile: true` identifies phones, not tablets.
  //    Handle conflicting signals conservatively if a real large-screen fine-pointer desktop OS reports it.
  if (input.uaDataMobile === true) {
    const looksLikeRealDesktop =
      hasDesktopPointer &&
      hasScreenMetrics &&
      minScreen >= 720 &&
      /\b(Windows|Macintosh|CrOS)\b/i.test(`${ua} ${uaDataPlatform}`);
    if (looksLikeRealDesktop) {
      return {
        category: 'desktop',
        isSupported: true,
        reason: 'conflicting-desktop-over-uadata',
      };
    }
    return { category: 'mobile', isSupported: false, reason: 'ua-data-mobile' };
  }

  // 4. Android UA: distinguish phone vs tablet
  if (ANDROID_RE.test(ua)) {
    if (MOBILE_TOKEN_RE.test(ua)) {
      return { category: 'mobile', isSupported: false, reason: 'android-mobile-ua' };
    }
    if (hasPhoneSizedScreen && !TABLET_HINT_RE.test(ua)) {
      return { category: 'mobile', isSupported: false, reason: 'android-phone-screen' };
    }
    return { category: 'tablet', isSupported: true, reason: 'android-tablet-ua' };
  }

  // 5. Explicit tablet keywords (e.g. PlayBook, Kindle, Silk)
  if (TABLET_HINT_RE.test(ua)) {
    return { category: 'tablet', isSupported: true, reason: 'tablet-hint-ua' };
  }

  // 6. Desktop-site mode detection for touch-only phones exposing real screen dimensions:
  //    - iPhone Safari "Request Desktop Website" reports `Macintosh` / `MacIntel` + touch points
  //      and keeps the phone's physical screen size (< 560px short side), whereas iPads are >= 744px.
  //    - Android Chrome "Desktop site" hides `Android`/`Mobile` from UA but commonly retains
  //      `Linux armv8l`/`aarch64` or `uaData.platform === 'Android'`, touch-only pointer, and phone screen.
  const isAppleDesktopUa = /Macintosh|MacIntel/i.test(ua) || /^MacIntel$/i.test(platform);
  if (isAppleDesktopUa && maxTouchPoints > 1) {
    if (hasPhoneSizedScreen && !input.anyHover) {
      return { category: 'mobile', isSupported: false, reason: 'ios-desktop-mode-phone' };
    }
    return { category: 'tablet', isSupported: true, reason: 'ipados-desktop-ua' };
  }

  if (
    isTouchOnlyCoarse &&
    hasPhoneSizedScreen &&
    (uaDataPlatform.toLowerCase() === 'android' ||
      ARM_LINUX_PLATFORM_RE.test(platform) ||
      maxTouchPoints >= 2)
  ) {
    return { category: 'mobile', isSupported: false, reason: 'touch-only-phone-hardware' };
  }

  // 7. Android tablet in Desktop site mode (large screen + Android/ARM platform + touch)
  if (
    maxTouchPoints > 0 &&
    !hasPhoneSizedScreen &&
    (uaDataPlatform.toLowerCase() === 'android' || ARM_LINUX_PLATFORM_RE.test(platform))
  ) {
    return { category: 'tablet', isSupported: true, reason: 'android-tablet-desktop-ua' };
  }

  // 8. Recognized desktop OS / platform
  if (DESKTOP_OS_RE.test(`${ua} ${platform} ${uaDataPlatform}`)) {
    return { category: 'desktop', isSupported: true, reason: 'desktop-os' };
  }

  // 9. Conservative fallback: avoid blocking legitimate unknown browsers/devices
  return { category: 'unknown', isSupported: true, reason: 'unknown-fallback' };
}

/**
 * Returns true only when support status changes (`supported <-> blocked`), avoiding
 * unnecessary workspace remounts on orientation or resize changes.
 */
export function hasDeviceSupportChanged(
  prev: DeviceClassification,
  next: DeviceClassification
): boolean {
  return prev.isSupported !== next.isSupported;
}

function readMediaQuery(query: string): boolean | undefined {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return undefined;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return undefined;
  }
}

/**
 * Collects live browser signals synchronously (before mounting Three.js/R3F/stores)
 * and returns the device classification.
 */
export function classifyCurrentDevice(): DeviceClassification {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { category: 'unknown', isSupported: true, reason: 'non-browser' };
  }

  const nav = navigator as Navigator & { userAgentData?: NavigatorUADataLike };
  return classifyDevice({
    userAgent: nav.userAgent ?? '',
    platform: nav.platform ?? '',
    maxTouchPoints: typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0,
    screenWidth: typeof window.screen?.width === 'number' ? window.screen.width : 0,
    screenHeight: typeof window.screen?.height === 'number' ? window.screen.height : 0,
    uaDataMobile:
      typeof nav.userAgentData?.mobile === 'boolean'
        ? nav.userAgentData.mobile
        : undefined,
    uaDataPlatform:
      typeof nav.userAgentData?.platform === 'string'
        ? nav.userAgentData.platform
        : undefined,
    coarsePointer: readMediaQuery('(pointer: coarse)'),
    anyFinePointer: readMediaQuery('(any-pointer: fine)'),
    anyHover: readMediaQuery('(any-hover: hover)'),
  });
}

/**
 * Listens for meaningful hardware/pointer/orientation changes (not continuous window resizes)
 * and notifies only when `isSupported` actually transitions.
 */
export function subscribeDeviceSupportChanges(
  initial: DeviceClassification,
  onSupportChange: (next: DeviceClassification) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  let current = initial;

  const evaluate = () => {
    const next = classifyCurrentDevice();
    if (hasDeviceSupportChanged(current, next)) {
      current = next;
      onSupportChange(next);
    }
  };

  const mqls: MediaQueryList[] = [];
  if (typeof window.matchMedia === 'function') {
    for (const q of ['(pointer: coarse)', '(any-pointer: fine)', '(any-hover: hover)']) {
      try {
        const mql = window.matchMedia(q);
        mql.addEventListener?.('change', evaluate);
        mqls.push(mql);
      } catch {
        // Ignore unsupported queries
      }
    }
  }
  window.addEventListener('orientationchange', evaluate);

  return () => {
    window.removeEventListener('orientationchange', evaluate);
    for (const mql of mqls) {
      mql.removeEventListener?.('change', evaluate);
    }
  };
}
