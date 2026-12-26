import { describe, expect, it } from 'vitest';
import mainSource from '../main.tsx?raw';
import mobileScreenSource from '../components/ui/MobileUnsupportedScreen.tsx?raw';
import { classifyDevice, hasDeviceSupportChanged } from './deviceSupport';

describe('deviceSupport: desktop & tablet stay supported, mobile phones are blocked', () => {
  it('classifies Windows desktop/laptop, touch laptop, macOS, Linux, and narrow resized desktop windows as desktop', () => {
    // Windows desktop Chrome
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 0,
        screenWidth: 1920,
        screenHeight: 1080,
        uaDataMobile: false,
        uaDataPlatform: 'Windows',
        coarsePointer: false,
        anyFinePointer: true,
        anyHover: true,
      })
    ).toMatchObject({ category: 'desktop', isSupported: true });

    // Windows touchscreen laptop (1366x768)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Win32',
        maxTouchPoints: 10,
        screenWidth: 1366,
        screenHeight: 768,
        uaDataMobile: false,
        uaDataPlatform: 'Windows',
        coarsePointer: false,
        anyFinePointer: true,
        anyHover: true,
      })
    ).toMatchObject({ category: 'desktop', isSupported: true });

    // macOS desktop browser (including narrow resized browser window; screen remains 1440x900)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 0,
        screenWidth: 1440,
        screenHeight: 900,
        coarsePointer: false,
        anyFinePointer: true,
        anyHover: true,
      })
    ).toMatchObject({ category: 'desktop', isSupported: true });

    // Linux desktop browser
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Linux x86_64',
        maxTouchPoints: 0,
        screenWidth: 1920,
        screenHeight: 1080,
        uaDataMobile: false,
        uaDataPlatform: 'Linux',
        coarsePointer: false,
        anyFinePointer: true,
        anyHover: true,
      })
    ).toMatchObject({ category: 'desktop', isSupported: true });
  });

  it('classifies iPads (classic, iPadOS desktop UA, Magic Keyboard) and Android tablets (portrait & landscape) as tablet', () => {
    // iPad Safari
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
        platform: 'iPad',
        maxTouchPoints: 5,
        screenWidth: 768,
        screenHeight: 1024,
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'tablet', isSupported: true });

    // iPadOS desktop-style UA (iPad mini 744x1133)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
        screenWidth: 744,
        screenHeight: 1133,
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'tablet', isSupported: true });

    // iPad Pro with Magic Keyboard / Trackpad
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
        screenWidth: 1024,
        screenHeight: 1366,
        coarsePointer: true,
        anyFinePointer: true,
        anyHover: true,
      })
    ).toMatchObject({ category: 'tablet', isSupported: true });

    // Android tablet portrait (800x1280)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Linux aarch64',
        maxTouchPoints: 5,
        screenWidth: 800,
        screenHeight: 1280,
        uaDataMobile: false,
        uaDataPlatform: 'Android',
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'tablet', isSupported: true });

    // Android tablet landscape (1280x800)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Linux aarch64',
        maxTouchPoints: 5,
        screenWidth: 1280,
        screenHeight: 800,
        uaDataMobile: false,
        uaDataPlatform: 'Android',
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'tablet', isSupported: true });

    // Android tablet in Chrome "Desktop site" mode (1024x768)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Linux aarch64',
        maxTouchPoints: 5,
        screenWidth: 1024,
        screenHeight: 768,
        uaDataMobile: false,
        uaDataPlatform: 'Android',
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'tablet', isSupported: true });
  });

  it('classifies iPhone Safari, iPhone Chrome, iPod, and Android phones as mobile', () => {
    // iPhone Safari
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
        screenWidth: 390,
        screenHeight: 844,
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'mobile', isSupported: false });

    // iPhone Chrome (CriOS)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 CriOS/130.0.6723.78 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
        screenWidth: 393,
        screenHeight: 852,
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'mobile', isSupported: false });

    // iPod touch
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        platform: 'iPod',
        maxTouchPoints: 5,
        screenWidth: 320,
        screenHeight: 568,
        coarsePointer: true,
      })
    ).toMatchObject({ category: 'mobile', isSupported: false });

    // Android phone Chrome
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
        screenWidth: 360,
        screenHeight: 800,
        uaDataMobile: true,
        uaDataPlatform: 'Android',
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'mobile', isSupported: false });

    // Android phone omitting Mobile token but exposing phone-sized screen
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; CustomBrowser) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Linux aarch64',
        maxTouchPoints: 5,
        screenWidth: 375,
        screenHeight: 812,
        coarsePointer: true,
      })
    ).toMatchObject({ category: 'mobile', isSupported: false });
  });

  it('catches mobile phones using Desktop Site mode when reliable device hints remain exposed', () => {
    // Android Chrome "Desktop site" mode (UA spoofed to Linux x86_64, hardware screen still 390x844)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
        screenWidth: 390,
        screenHeight: 844,
        uaDataMobile: false,
        uaDataPlatform: 'Android',
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'mobile', isSupported: false });

    // iPhone Safari "Request Desktop Website" (UA says Macintosh, screen still 375x812)
    expect(
      classifyDevice({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
        screenWidth: 375,
        screenHeight: 812,
        coarsePointer: true,
        anyFinePointer: false,
        anyHover: false,
      })
    ).toMatchObject({ category: 'mobile', isSupported: false });
  });

  it('handles unknown UAs, conflicting hints, and avoids spurious support transitions', () => {
    // Unknown / empty UA defaults conservatively to supported
    const unknown = classifyDevice({ userAgent: '' });
    expect(unknown).toMatchObject({ category: 'unknown', isSupported: true });

    const mystery = classifyDevice({ userAgent: 'MysteryBrowser/1.0' });
    expect(mystery).toMatchObject({ category: 'unknown', isSupported: true });

    // Conflicting uaDataMobile: true on a genuine large-screen fine-pointer Windows desktop
    const desktop = classifyDevice({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      platform: 'Win32',
      maxTouchPoints: 0,
      screenWidth: 1920,
      screenHeight: 1080,
      uaDataMobile: true,
      uaDataPlatform: 'Windows',
      coarsePointer: false,
      anyFinePointer: true,
      anyHover: true,
    });
    expect(desktop).toMatchObject({ category: 'desktop', isSupported: true });

    // Full spoofing limitation: indistinguishable from desktop
    const spoofed = classifyDevice({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      platform: 'Win32',
      maxTouchPoints: 0,
      screenWidth: 1920,
      screenHeight: 1080,
      uaDataMobile: false,
      uaDataPlatform: 'Windows',
      coarsePointer: false,
      anyFinePointer: true,
      anyHover: true,
    });
    expect(spoofed).toMatchObject({ category: 'desktop', isSupported: true });

    // Transition guard avoids remounting across desktop/tablet/unknown
    const tablet = { category: 'tablet' as const, isSupported: true, reason: 'explicit-ipad' };
    const mobile = { category: 'mobile' as const, isSupported: false, reason: 'explicit-phone-ua' };
    expect(hasDeviceSupportChanged(desktop, tablet)).toBe(false);
    expect(hasDeviceSupportChanged(desktop, unknown)).toBe(false);
    expect(hasDeviceSupportChanged(mobile, tablet)).toBe(true);
    expect(hasDeviceSupportChanged(desktop, mobile)).toBe(true);
  });
});

describe('mobile gate startup isolation & restriction copy', () => {
  it('lazily imports App in main.tsx only after device classification succeeds and never unmounts live workspace', () => {
    expect(mainSource).toContain('classifyCurrentDevice()');
    expect(mainSource).toContain('subscribeDeviceSupportChanges');
    expect(mainSource).toContain("lazy(() => import('./App'))");
    expect(mainSource).toContain('if (isSupported) return;');
    expect(mainSource).not.toMatch(/^import\s+App\s+from\s+'\.\/App'/m);
  });

  it('renders the exact required message with chalkboard styling and zero 3D/store imports', () => {
    expect(mobileScreenSource).toContain(
      'Sorry! BeBoard is not available on mobile phones.'
    );
    expect(mobileScreenSource).toContain(
      'BeBoard is designed for PC, laptop, desktop and tablet devices to provide the'
    );
    expect(mobileScreenSource).toContain(
      'Please open BeBoard on a PC, laptop or tablet to continue.'
    );
    expect(mobileScreenSource).toContain('Thank you for understanding!');
    expect(mobileScreenSource).toContain('feTurbulence');
    expect(mobileScreenSource).not.toMatch(/from 'three'|@react-three|store\//);
    expect(mobileScreenSource).not.toMatch(/desktop\s*site|request desktop/i);
  });
});
