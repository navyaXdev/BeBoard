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

function BeBoardBootstrap() {
  const [isSupported, setIsSupported] = useState(initialDevice.isSupported);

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

  if (!isSupported) {
    return <MobileUnsupportedScreen />;
  }

  const AppComponent = getLazyApp();
  return (
    <Suspense fallback={null}>
      <AppComponent />
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BeBoardBootstrap />
  </StrictMode>
);
