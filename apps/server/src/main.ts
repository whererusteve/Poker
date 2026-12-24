import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContent } from '@poker/game';
import { listenOrFindRunning, openBrowser } from './desktop';
import { homeAddresses } from './network';
import { createGameServer } from './server';

/**
 * Start the game server.
 *
 *   npm run server          build everything, then start on port 8787
 *
 * Settings, all optional, as environment variables:
 *   PORT              port to listen on (8787)
 *   HOST              address to listen on (0.0.0.0 = every network this computer is on)
 *   STATIC_DIR        the built game (apps/client/dist)
 *   CONTENT_DIR       bots.yaml and ladder.yaml (content/)
 *   ALLOWED_ORIGINS   other web addresses allowed to connect, comma separated
 *   TRUST_PROXY       "cloudflare" with a Cloudflare Tunnel running on this computer, or "1" behind your
 *                     own proxy that sets X-Forwarded-For (with nothing else able to reach the server)
 *   DESKTOP           "1" for the double-click version: opens the browser, and copes with being started twice
 *   PACE              how long the dealer pauses, as a multiplier (1 = normal, 0.5 = twice as fast)
 */

const here = path.dirname(fileURLToPath(import.meta.url));
// Works from src/ (tsx) and from dist/ (the bundle): both sit two levels under the repo.
const repo = path.resolve(here, '../../..');

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '0.0.0.0';
const staticDir = path.resolve(process.env.STATIC_DIR ?? path.join(repo, 'apps/client/dist'));
const contentDir = path.resolve(process.env.CONTENT_DIR ?? path.join(repo, 'content'));
const pace = Number(process.env.PACE ?? 1);
if (!Number.isFinite(pace) || pace < 0 || pace > 5) {
  console.error('PACE must be a number from 0 to 5.');
  process.exit(1);
}

const content = loadContent(
  readFileSync(path.join(contentDir, 'bots.yaml'), 'utf8'),
  readFileSync(path.join(contentDir, 'ladder.yaml'), 'utf8'),
);
if (!content.ok) {
  console.error('The content files have problems:\n' + content.problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}

const hasGame = existsSync(path.join(staticDir, 'index.html'));
const onNetwork = host === '0.0.0.0' || host === '::';
const game = createGameServer({
  content: content.content,
  staticDir: hasGame ? staticDir : null,
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  trustProxy: process.env.TRUST_PROXY === 'cloudflare' ? 'cloudflare' : process.env.TRUST_PROXY === '1' ? 'forwarded' : null,
  homeAddresses: () => (onNetwork ? homeAddresses() : []),
  pace,
  log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
});

const desktop = process.env.DESKTOP === '1';
let listening: number;
if (desktop) {
  const found = await listenOrFindRunning(game, port, host);
  listening = found.port;
  openBrowser(`http://localhost:${listening}`);
  if (found.alreadyRunning) {
    console.log('\nThe game is already running, so this just opened it in your browser.\nYou can close this window. Leave the other one open.\n');
    process.exit(0);
  }
  console.log('\nThe game is running, and should have opened in your browser.');
} else {
  listening = await game.listen(port, host);
  console.log(`\nPoker server is running on port ${listening}.`);
}
if (!hasGame) console.log(`(No built game found at ${staticDir}: run "npm run build" first to serve it.)`);
console.log(`\n  On this computer:   http://localhost:${listening}`);
if (onNetwork) for (const a of homeAddresses()) console.log(`  On your network:    http://${a}:${listening}`);
console.log(desktop ? '\nKeep this window open while you play. Close it to stop the game.\n' : '\nPress Ctrl+C to stop.\n');

const stop = () => {
  console.log('\nClosing the tables…');
  void game.close().then(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('SIGHUP', stop); // the window was closed
