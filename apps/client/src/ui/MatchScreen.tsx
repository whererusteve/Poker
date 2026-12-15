import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { browserEquity } from '../game/equity';
import { GameController, type MatchController, type MatchSetup } from '@poker/game';
import type { DisplayState, MatchResult } from '@poker/game';
import { PACE, useSettings } from '../settings';
import { ActionBar } from './ActionBar';
import { Backdrop } from './Backdrop';
import { LogPanel, SettingsPanel, VerifyPanel } from './Panels';
import { TableView } from './TableView';

/**
 * One match on screen: starts a controller, shows the table and your controls,
 * and calls `onOver` when the match ends.
 */
export function MatchScreen({
  setup,
  title,
  onLeave,
  renderOver,
}: {
  setup: MatchSetup;
  title: string;
  onLeave: () => void;
  renderOver: (result: MatchResult, state: DisplayState) => React.ReactNode;
}) {
  const [settings] = useSettings();
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [controller, setController] = useState<GameController | null>(null);

  useEffect(() => {
    const c = new GameController(setup, {
      equity: browserEquity,
      pace: () => PACE[settingsRef.current.gameSpeed],
      shotClock: () => settingsRef.current.shotClock,
    });
    setController(c);
    c.start();
    return () => c.dispose();
  }, [setup]);

  if (!controller) return <Backdrop />;
  return <MatchView controller={controller} title={title} onLeave={onLeave} renderOver={renderOver} />;
}

/** The table, your controls and the side panels, for any match: solo or online. */
export function MatchView({
  controller,
  title,
  onLeave,
  renderOver,
  online = false,
  banner,
}: {
  controller: MatchController;
  title: string;
  onLeave: () => void;
  renderOver: (result: MatchResult, state: DisplayState) => React.ReactNode;
  online?: boolean;
  /** A notice across the top, e.g. "Reconnecting…". */
  banner?: React.ReactNode;
}) {
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  const [panel, setPanel] = useState<'verify' | 'log' | 'settings' | 'leave' | null>(null);
  const lastLog = state.log[state.log.length - 1];
  const verified = state.history.find((h) => h.reveal);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && panel) setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  return (
    <div className="match">
      <Backdrop hype={state.runout} />
      <header className="topbar">
        <button type="button" className="btn icon ghost" aria-label="Leave the match" onClick={() => setPanel('leave')}>
          ✕
        </button>
        <div className="topbar-mid">
          <div className="eyebrow">{title}</div>
          <div className="num hand-info">
            {state.handNumber > 0 ? `HAND ${state.handNumber} · ${state.smallBlind.toLocaleString('en-US')}/${state.bigBlind.toLocaleString('en-US')}` : 'SHUFFLING…'}
          </div>
        </div>
        <div className="topbar-right">
          <button
            type="button"
            className={`btn icon ghost verify-btn${verified?.reveal ? (state.history.every((h) => !h.reveal || h.reveal.ok) ? ' ok' : ' bad') : ''}`}
            aria-label="Verify the deal"
            title="Verify the deal"
            onClick={() => setPanel('verify')}
          >
            ✔
          </button>
          <button type="button" className="btn icon ghost" aria-label="Hand log" title="Hand log" onClick={() => setPanel('log')}>
            ☰
          </button>
          <button type="button" className="btn icon ghost" aria-label="Settings" title="Settings" onClick={() => setPanel('settings')}>
            ⚙
          </button>
        </div>
      </header>

      {banner}

      <main className="table-wrap">
        <TableView state={state} />
      </main>

      <ActionBar state={state} onAct={(a) => controller.act(a)} />

      {/* Screen readers hear each line of the hand as it happens. */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {lastLog?.text}
      </div>

      {panel === 'verify' && <VerifyPanel state={state} onClose={() => setPanel(null)} online={online} />}
      {panel === 'log' && <LogPanel state={state} onClose={() => setPanel(null)} />}
      {panel === 'settings' && <SettingsPanel onClose={() => setPanel(null)} />}
      {panel === 'leave' && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Leave the match?">
          <div className="overlay-card panel">
            <h2 className="neon-m">Leave the table?</h2>
            <p>
              {online
                ? state.status === 'playing'
                  ? "The game goes on without you: you'll be folded every hand until it ends."
                  : 'You can come back to this table with its code.'
                : 'This match ends and your chips stay here.'}
            </p>
            <div className="row">
              <button type="button" className="btn" onClick={() => setPanel(null)} autoFocus>
                Keep playing
              </button>
              <button type="button" className="btn magenta" onClick={onLeave}>
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
      {state.status === 'match-over' && state.result && <div className="overlay match-over" role="dialog" aria-label="Match over">{renderOver(state.result, state)}</div>}
    </div>
  );
}
