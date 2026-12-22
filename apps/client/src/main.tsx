import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/monoton';
import '@fontsource/audiowide';
import '@fontsource/orbitron/500.css';
import '@fontsource/orbitron/700.css';
import '@fontsource-variable/inter';
import './styles/theme.css';
import './styles/backdrop.css';
import './styles/table.css';
import './styles/screens.css';
import { App } from './App';
import { IS_DOWNLOAD, watchForInstall } from './install';

watchForInstall();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline support, in the built game only (never while developing). The one-file
// download is already offline.
if (import.meta.env.PROD && !IS_DOWNLOAD) {
  try {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {
          // Not allowed here (a preview frame, say): the game still works online.
        });
      });
    }
  } catch {
    // Some sandboxed pages throw on merely looking: same answer, carry on.
  }
}
