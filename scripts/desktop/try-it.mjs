/**
 * Starts the double-click version the way a person would, and checks it works.
 *
 *   node scripts/desktop/try-it.mjs path/to/Poker
 */
import { spawn, execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const folder = path.resolve(process.argv[2]);
const launcher = path.join(folder, readdirSync(folder).find((f) => /^start.poker\./i.test(f)));
const windows = process.platform === 'win32';
const started = [];

function start() {
  // Leave out our own Node.js, to prove the folder brings its own.
  const PATH = (process.env.PATH ?? '').split(path.delimiter).filter((p) => !/node/i.test(p)).join(path.delimiter);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  const child = windows
    ? spawn('cmd.exe', ['/d', '/s', '/c', `""${launcher}""`], { env: { ...env, PATH }, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: true })
    : spawn(launcher, [], { env: { ...env, PATH }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const run = { child, text: '', ended: new Promise((r) => child.on('close', r)) };
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (run.text += d));
  started.push(run);
  return run;
}

const get = (port, where) =>
  new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: where, headers: { Host: `localhost:${port}` } }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d)).on('end', () => resolve(body));
    }).on('error', () => resolve(''));
  });

async function until(what, check, run) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return console.log(`ok   ${what}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${what}: not after 30 seconds.\nThe window said:\n${run.text}`);
}

// Something else is already using the usual port.
const other = http.createServer((_q, r) => r.end('another program'));
await new Promise((r) => other.listen(8787, '0.0.0.0', r));
try {
  const first = start();
  await until('starts, and steps around a busy port', async () => (await get(8788, '/healthz')) === 'ok', first);
  await until('serves the game', async () => (await get(8788, '/')).includes('No-Limit Hold'), first);
  await until('says how to stop it', async () => first.text.includes('Close it to stop the game'), first);
  const second = start();
  await until('a second double-click finds the first', async () => second.text.includes('already running'), second);
  await second.ended;
  // Close the window.
  if (windows) execFileSync('taskkill', ['/pid', String(first.child.pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-first.child.pid, 'SIGHUP');
  await until('closing the window stops it', async () => (await get(8788, '/healthz')) === '', first);
  console.log(first.text);
} finally {
  other.close();
  for (const { child } of started) {
    try {
      if (windows) execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Already stopped.
    }
  }
}
process.exit(0);
