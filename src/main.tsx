import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { initGlobalErrorTracking } from './utils/errorLogger.ts';

initGlobalErrorTracking();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Handle Vite dynamic-import preload failures (stale hashed chunk after deploy)
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const last = Number(sessionStorage.getItem('vl_preload_reload_at') || '0');
    if (Date.now() - last > 15000) {
      sessionStorage.setItem('vl_preload_reload_at', String(Date.now()));
      window.location.reload();
    }
  } catch {
    // Ignore storage errors
  }
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        registration.update().catch(() => {});
      })
      .catch((error) => {
        console.warn('VishLink service worker registration failed:', error);
      });
  });
}
