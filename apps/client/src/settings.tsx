import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

/**
 * Player settings, saved on this device. Accessibility first (plan §11):
 * four-colour deck, reduce motion, low effects, text size.
 */
export interface Settings {
  fourColorDeck: boolean;
  reduceMotion: boolean;
  lowEffects: boolean;
  scanlines: boolean;
  textSize: 'normal' | 'large' | 'larger';
  gameSpeed: 'relaxed' | 'normal' | 'fast';
  shotClock: 0 | 15 | 30;
}

const KEY = 'poker.settings.v1';

function systemPrefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function defaultSettings(): Settings {
  return {
    fourColorDeck: false,
    reduceMotion: systemPrefersReducedMotion(),
    lowEffects: false,
    scanlines: true,
    textSize: 'normal',
    gameSpeed: 'normal',
    shotClock: 0,
  };
}

export function loadSettings(): Settings {
  const base = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    return { ...base, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    return base;
  }
}

export const PACE: Record<Settings['gameSpeed'], number> = { relaxed: 1.4, normal: 1, fast: 0.55 };

const SettingsContext = createContext<[Settings, (next: Partial<Settings>) => void] | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      // Private browsing or storage turned off: settings just won't be remembered.
    }
    const root = document.documentElement;
    root.dataset.fourColor = String(settings.fourColorDeck);
    root.dataset.reduceMotion = String(settings.reduceMotion);
    root.dataset.lowEffects = String(settings.lowEffects);
    root.dataset.scanlines = String(settings.scanlines);
    root.dataset.textSize = settings.textSize;
  }, [settings]);

  const update = (next: Partial<Settings>) => setSettings((s) => ({ ...s, ...next }));
  return <SettingsContext.Provider value={[settings, update]}>{children}</SettingsContext.Provider>;
}

export function useSettings(): [Settings, (next: Partial<Settings>) => void] {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used inside SettingsProvider');
  return ctx;
}
