import { useSyncExternalStore } from 'react';

/** True in the one-file download (dist/holdem.html), which has no server behind it. */
export const IS_DOWNLOAD = import.meta.env.MODE === 'download';

/** The one-file download, served beside the normal build. */
export const DOWNLOAD_FILE = './holdem.html';

/** Chrome and Edge hand the page this event when the game can be installed. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallPrompt | null = null;
let installed = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

/** Listen from the very start: the browser only makes the offer once. */
export function watchForInstall(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer = e as InstallPrompt;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    installed = true;
    changed();
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Whether the browser is offering to install the game right now, and whether it just did. */
export function useInstall(): { canInstall: boolean; installed: boolean } {
  const canInstall = useSyncExternalStore(subscribe, () => offer !== null);
  const done = useSyncExternalStore(subscribe, () => installed);
  return { canInstall, installed: done };
}

export async function install(): Promise<void> {
  const current = offer;
  if (!current) return;
  offer = null; // each offer works once
  changed();
  await current.prompt();
}

/** Opened from its own icon, rather than in a browser tab. */
export function isInstalledApp(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** iPhones and iPads (recent iPads call themselves Macs, but Macs have no touch screen). */
export function isApplePhoneOrTablet(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}
