import { StrictMode, Suspense, lazy } from 'react';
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
import { classifyCurrentDevice } from './utils/deviceSupport';

const device = classifyCurrentDevice();
const LazyApp = device.isSupported ? lazy(() => import('./App')) : null;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {LazyApp ? (
      <Suspense fallback={null}>
        <LazyApp />
      </Suspense>
    ) : (
      <MobileUnsupportedScreen />
    )}
  </StrictMode>
);
