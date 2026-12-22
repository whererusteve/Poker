import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * The download version: the whole game in one file, dist/holdem.html.
 * Double-click it and it plays against the bots, with no server and no internet.
 *
 * It's the same game as the normal build. The only difference is that the
 * scripts, styles and fonts are written into the page instead of sitting beside it.
 */
function oneFile(name: string): Plugin {
  return {
    name: 'one-file',
    enforce: 'post',
    generateBundle(_options, bundle) {
      let js = '';
      let css = '';
      let html = '';
      for (const [key, file] of Object.entries(bundle)) {
        if (file.type === 'chunk') js += file.code;
        else if (key.endsWith('.css')) css += String(file.source);
        else if (key.endsWith('.html')) html = String(file.source);
        else this.error(`${key} would be left out of the one-file download`);
        delete bundle[key];
      }
      // Every browser that runs the game reads the newer woff2 fonts, so drop the older copies.
      css = css.replace(/,\s*url\([^)]*\)\s*format\(["']?woff["']?\)/g, '');
      const icon = `data:image/svg+xml;base64,${readFileSync(new URL('./public/icon.svg', import.meta.url)).toString('base64')}`;
      html = html
        .replace(/\s*<link rel="(?:manifest|apple-touch-icon|stylesheet|modulepreload)"[^>]*>/g, '')
        .replace(/\s*<script type="module"[^>]*><\/script>/g, '')
        .replace(/(<link rel="icon" href=")[^"]*/, (_m, start: string) => start + icon)
        .replace('</head>', () => `  <style>${css}</style>\n    <script type="module">${js.replace(/<\/script/gi, '<\\/script')}</script>\n  </head>`);
      this.emitFile({ type: 'asset', fileName: name, source: html });
    },
  };
}

export default defineConfig({
  plugins: [react(), oneFile('holdem.html')],
  base: './',
  publicDir: false,
  build: {
    target: 'es2022',
    // It goes in beside the normal build, so don't clear that out.
    emptyOutDir: false,
    assetsInlineLimit: () => true,
    cssCodeSplit: false,
    modulePreload: false,
    chunkSizeWarningLimit: 2000,
  },
  worker: { format: 'es' },
});
