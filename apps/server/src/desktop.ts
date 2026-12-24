import { spawn } from 'node:child_process';
import type { GameServer } from './server';

/**
 * Helpers for the double-click version (scripts/make-desktop.mjs), where the
 * person starting the server sees a window and a browser, not a command line.
 */

/** Open a page in the person's usual browser. If that fails, the address is on screen anyway. */
export function openBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true })
    .on('error', () => {})
    .unref();
}

/** Is the thing already using this port another copy of this game? */
async function isThisGame(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://localhost:${port}/network.json`, { signal: AbortSignal.timeout(2000) });
    return Array.isArray(((await res.json()) as { links?: unknown }).links);
  } catch {
    return false;
  }
}

/**
 * Start on the usual port. If the game is already running there (a second
 * double-click), say so; if some other program has it, try the next few.
 */
export async function listenOrFindRunning(game: GameServer, port: number, host: string): Promise<{ port: number; alreadyRunning: boolean }> {
  for (let p = port; ; p++) {
    try {
      return { port: await game.listen(p, host), alreadyRunning: false };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE' || p >= port + 10) throw err;
      if (await isThisGame(p)) return { port: p, alreadyRunning: true };
    }
  }
}
