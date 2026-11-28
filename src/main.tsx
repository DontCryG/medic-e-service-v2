import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Sentry, initSentry } from './lib/sentry';
import AppErrorFallback from './components/common/AppErrorFallback';
import { clearChunkReloadFlag, tryReloadOnceForChunk } from './utils/chunkReload';
import './index.css';
import App from './App.tsx';

// Init Sentry BEFORE anything else renders
initSentry();

const container = document.getElementById('root')!;

// Clear reload flag after a healthy boot
window.addEventListener('load', clearChunkReloadFlag);

// Auto-reload at most once when Vite fails to fetch lazy-loaded chunks (e.g. after deployment)
window.addEventListener('vite:preloadError', () => {
  tryReloadOnceForChunk();
});

createRoot(container).render(
  <StrictMode>
    <Sentry.ErrorBoundary
      fallback={({ error, resetError }) => (
        <AppErrorFallback error={error} resetError={resetError} />
      )}
    >
      <App />
    </Sentry.ErrorBoundary>
  </StrictMode>,
);
