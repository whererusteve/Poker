/**
 * Makes the double-click version: a folder with the game, its server and the
 * Node.js program that runs them, so nobody has to install or type anything.
 *
 *   npm run desktop                 every kind, zipped, into dist/desktop
 *   npm run desktop -- mac-apple    just one: mac-apple, mac-intel, windows or linux
 *   npm run desktop -- linux --no-zip
 *
 * Node.js comes from nodejs.org, and each download is checked against the
 * checksums published there.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const NODE = 'v22.24.0';
const KINDS = {
  'mac-apple': { file: `node-${NODE}-darwin-arm64.tar.gz`, launcher: 'Start Poker.command' },
  'mac-intel': { file: `node-${NODE}-darwin-x64.tar.gz`, launcher: 'Start Poker.command' },
  windows: { file: 'win-x64/node.exe', launcher: 'Start Poker.bat' },
  linux: { file: `node-${NODE}-linux-x64.tar.gz`, launcher: 'start-poker.sh' },
};

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(repo, 'dist/desktop');
const args = process.argv.slice(2);
const zip = !args.includes('--no-zip');
const wanted = args.filter((a) => !a.startsWith('--'));
const kinds = wanted.length ? wanted : ['mac-apple', 'mac-intel', 'windows'];
for (const k of kinds) if (!KINDS[k]) throw new Error(`I don't know "${k}". Pick from: ${Object.keys(KINDS).join(', ')}`);

const server = path.join(repo, 'apps/server/dist/server.mjs');
const site = path.join(repo, 'apps/client/dist');
if (!existsSync(server) || !existsSync(path.join(site, 'index.html'))) throw new Error('Run "npm run build" first.');

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

const base = `https://nodejs.org/dist/${NODE}`;
const sums = (await download(`${base}/SHASUMS256.txt`)).toString();

async function nodeFile(file) {
  const cached = path.join(out, 'cache', `${NODE}-${path.basename(file)}`);
  const expected = sums.split('\n').map((l) => l.split(/\s+/)).find(([, name]) => name === file)?.[0];
  if (!expected) throw new Error(`No published checksum for ${file}`);
  const ok = (data) => createHash('sha256').update(data).digest('hex') === expected;
  if (existsSync(cached) && ok(readFileSync(cached))) return cached;
  const data = await download(`${base}/${file}`);
  if (!ok(data)) throw new Error(`${file} doesn't match its published checksum`);
  mkdirSync(path.dirname(cached), { recursive: true });
  writeFileSync(cached, data);
  return cached;
}

const license = await download(`https://raw.githubusercontent.com/nodejs/node/${NODE}/LICENSE`);

for (const kind of kinds) {
  const { file, launcher } = KINDS[kind];
  const folder = path.join(out, kind, 'Poker');
  const files = path.join(folder, 'files');
  rmSync(path.join(out, kind), { recursive: true, force: true });
  mkdirSync(files, { recursive: true });

  const fetched = await nodeFile(file);
  if (kind === 'windows') cpSync(fetched, path.join(files, 'node.exe'));
  else {
    const inside = `${path.basename(file, '.tar.gz')}/bin/node`;
    execFileSync('tar', ['-xzf', path.basename(fetched), '-C', path.relative(path.dirname(fetched), files), inside], { cwd: path.dirname(fetched) });
    renameSync(path.join(files, inside), path.join(files, 'node'));
    rmSync(path.join(files, inside.split('/')[0]), { recursive: true });
    chmodSync(path.join(files, 'node'), 0o755);
  }

  cpSync(server, path.join(files, 'server.mjs'));
  cpSync(site, path.join(files, 'game'), { recursive: true });
  cpSync(path.join(repo, 'content'), path.join(files, 'content'), { recursive: true });
  writeFileSync(path.join(files, 'LICENSE-nodejs.txt'), license);

  const how = path.join(repo, 'scripts/desktop');
  const text = (name) => readFileSync(path.join(how, name), 'utf8').replace(/\r\n/g, '\n');
  const save = (name, body) => writeFileSync(path.join(folder, name), kind === 'windows' ? body.replace(/\n/g, '\r\n') : body);
  save(launcher, text(kind === 'windows' ? 'start.bat' : 'start.sh'));
  if (kind !== 'windows') chmodSync(path.join(folder, launcher), 0o755);
  save('Read me first.txt', text(kind === 'windows' ? 'read-me-windows.txt' : 'read-me-mac.txt'));

  if (zip) {
    const target = path.join(out, `Poker-${kind}.zip`);
    rmSync(target, { force: true });
    execFileSync('zip', ['-qry', target, 'Poker'], { cwd: path.join(out, kind) });
    console.log(`Made ${path.relative(repo, target)}`);
  } else console.log(`Made ${path.relative(repo, folder)}`);
}
