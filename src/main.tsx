import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/oswald/600.css';
import '@fontsource/oswald/700.css';
import '@fontsource/barlow-condensed/400.css';
import '@fontsource/barlow-condensed/400-italic.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/700-italic.css';
import '@fontsource/caveat/400.css';
import '@fontsource/caveat/600.css';
import '@fontsource/caveat/700.css';
import '@fontsource/permanent-marker/400.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/400-italic.css';
import '@fontsource/ibm-plex-mono/700.css';
import '@fontsource/ibm-plex-mono/700-italic.css';
import './index.css';
import { MobileUnsupportedScreen } from './components/ui/MobileUnsupportedScreen';
import {
  classifyCurrentDevice,
  subscribeDeviceSupportChanges,
} from './utils/deviceSupport';

const initialDevice = classifyCurrentDevice();
let cachedLazyApp: ReturnType<typeof lazy> | null = initialDevice.isSupported
  ? lazy(() => import('./App'))
  : null;

function getLazyApp() {
  if (!cachedLazyApp) {
    cachedLazyApp = lazy(() => import('./App'));
  }
  return cachedLazyApp;
}

function canCreateWebGLContext(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    lose?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function WebGLUnavailableScreen() {
  const isDesktop = Boolean(window.beboardDesktop?.isDesktop);
  return (
    <main
      role="alert"
      className="flex h-dvh w-full items-center justify-center bg-[#121815] px-6 text-[#EAE2CF]"
    >
      <div className="max-w-[28rem] rounded-[6px] border border-[#8A6F4D]/70 bg-[#1B221F] p-6 text-center shadow-2xl">
        <h1 className="font-hud-heading text-xl tracking-[0.06em]">
          Graphics Support Unavailable
        </h1>
        <p className="mt-3 font-hud-data text-base text-[#CFC5B0]">
          BeBoard could not initialize WebGL graphics on this device. Please update
          your graphics drivers or enable hardware acceleration and try again.
        </p>
        {isDesktop && (
          <p className="mt-3 font-hud-data text-sm text-[#A69C89]">
            Desktop logs are saved in your BeBoard logs folder under{' '}
            <code>%APPDATA%\BeBoard\logs\main.log</code>.
          </p>
        )}
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-5 min-h-[40px] rounded-[4px] border border-[#1E5440] bg-[#1E5440] px-5 font-hud-heading text-xs tracking-[0.08em] text-[#F3EDE0] hover:bg-[#24624B]"
        >
          Reload
        </button>
      </div>
    </main>
  );
}

const initialWebGLOk = initialDevice.isSupported ? canCreateWebGLContext() : true;

function BeBoardBootstrap() {
  const [isSupported, setIsSupported] = useState(initialDevice.isSupported);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    // Never unmount an already-running workspace on resize/orientation/pointer changes.
    // Only re-check while blocked so switching away from mobile emulation can unlock cleanly.
    if (isSupported) return;
    return subscribeDeviceSupportChanges(initialDevice, (next) => {
      if (next.isSupported) {
        setIsSupported(true);
      }
    });
  }, [isSupported]);

  useEffect(() => {
    const onLost = (e: Event) => {
      if (e.target instanceof HTMLCanvasElement && e.target.isConnected) {
        setContextLost(true);
      }
    };
    const onRestored = (e: Event) => {
      if (e.target instanceof HTMLCanvasElement && e.target.isConnected) {
        setContextLost(false);
      }
    };
    document.addEventListener('webglcontextlost', onLost, true);
    document.addEventListener('webglcontextrestored', onRestored, true);
    return () => {
      document.removeEventListener('webglcontextlost', onLost, true);
      document.removeEventListener('webglcontextrestored', onRestored, true);
    };
  }, []);

  if (!isSupported) {
    return <MobileUnsupportedScreen />;
  }

  if (!initialWebGLOk) {
    return <WebGLUnavailableScreen />;
  }

  const AppComponent = getLazyApp();
  return (
    <>
      <Suspense fallback={null}>
        <AppComponent />
      </Suspense>
      {contextLost && (
        <div
          role="alertdialog"
          aria-live="assertive"
          className="fixed bottom-5 left-1/2 z-[1000] flex -translate-x-1/2 items-center gap-3 rounded-[5px] border border-[#8A6F4D] bg-[#1B221F]/95 px-4 py-2.5 text-[#EAE2CF] shadow-2xl"
        >
          <span className="font-hud-data text-sm font-semibold">
            Graphics context was interrupted. Waiting to restore…
          </span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[32px] rounded-[4px] border border-[#1E5440] bg-[#1E5440] px-3 font-hud-heading text-[11px] tracking-[0.08em] text-[#F3EDE0] hover:bg-[#24624B]"
          >
            Reload
          </button>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BeBoardBootstrap />
  </StrictMode>
);
