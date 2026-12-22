import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Tells the offline helper (public/sw.js) which built files to save on the first visit. */
function precache(): Plugin {
  return {
    name: 'precache',
    apply: 'build',
    writeBundle(options, bundle) {
      const built = Object.keys(bundle).filter((f) => /\.(js|css|woff2)$/.test(f)).map((f) => `./${f}`);
      const files = ['./', './manifest.webmanifest', './icon.svg', './icon-192.png', ...built];
      const target = path.join(options.dir!, 'sw.js');
      const source = readFileSync(target, 'utf8');
      const filled = source.replace('const PRECACHE = [];', () => `const PRECACHE = ${JSON.stringify(files)};`);
      if (filled === source) this.error('sw.js has no PRECACHE list to fill in');
      writeFileSync(target, filled);
    },
  };
}

export default defineConfig({
  plugins: [react(), precache()],
  // Relative paths, so the built game runs from any folder or host.
  base: './',
  server: {
    host: true,
    // In development the game server runs separately (npm run dev:server): pass the live connection through to it.
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
  worker: { format: 'es' },
});
