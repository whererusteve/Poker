import type { Action } from '@poker/engine';
import { useEffect, useMemo, useState } from 'react';
import type { DisplayState } from '@poker/game';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * Your controls: big thumb-sized buttons along the bottom, a raise panel with
 * quick sizes, and keyboard shortcuts on desktop (F, C or K, R, A, Enter, Esc).
 */
export function ActionBar({ state, onAct }: { state: DisplayState; onAct: (a: Action) => string | null }) {
  const prompt = state.prompt;
  const [raising, setRaising] = useState(false);
  const [amount, setAmount] = useState(0);
  const [confirmFold, setConfirmFold] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const legal = prompt?.legal ?? null;

  useEffect(() => {
    setRaising(false);
    setConfirmFold(false);
    setError(null);
    if (legal) setAmount(legal.minTo);
  }, [prompt?.startedAt]); // reset only when a new decision starts

  const totalPot = state.pot + state.seats.reduce((a, s) => a + s.bet, 0);
  const currentBet = Math.max(0, ...state.seats.map((s) => s.bet));

  const presets = useMemo(() => {
    if (!legal) return [];
    const clamp = (v: number) => Math.min(legal.maxTo, Math.max(legal.minTo, Math.round(v)));
    const afterCall = totalPot + legal.toCall;
    const list: [string, number][] = [
      ['Min', legal.minTo],
      ['½ pot', clamp(currentBet + afterCall / 2)],
      ['¾ pot', clamp(currentBet + (afterCall * 3) / 4)],
      ['Pot', clamp(currentBet + afterCall)],
      ['All in', legal.maxTo],
    ];
    return list.filter(([, v], i) => i === 0 || i === list.length - 1 || (v > legal.minTo && v < legal.maxTo));
  }, [legal, totalPot, currentBet]);

  const send = (a: Action) => {
    const err = onAct(a);
    setError(err);
  };

  const fold = () => {
    if (!legal) return;
    if (legal.canCheck && !confirmFold) {
      setConfirmFold(true);
      return;
    }
    send({ type: 'fold' });
  };
  const checkCall = () => legal && send(legal.canCheck ? { type: 'check' } : { type: 'call' });
  const allIn = () => legal?.canBetOrRaise && send({ type: 'allIn' });
  const openRaise = () => {
    if (!legal?.canBetOrRaise) return;
    if (legal.minTo >= legal.maxTo) {
      send({ type: 'allIn' });
      return;
    }
    setRaising(true);
  };
  const confirmRaise = () => {
    if (!legal) return;
    send(amount >= legal.maxTo ? { type: 'allIn' } : { type: legal.aggressiveVerb, to: amount });
  };

  useEffect(() => {
    if (!legal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'f') fold();
      else if (k === 'c' || k === 'k') checkCall();
      else if (k === 'r' || k === 'b') (raising ? confirmRaise : openRaise)();
      else if (k === 'a') allIn();
      else if (k === 'escape') setRaising(false);
      else if (k === 'enter' && raising) confirmRaise();
      else if (raising && (k === 'arrowup' || k === 'arrowright')) setAmount((v) => Math.min(legal.maxTo, v + state.bigBlind));
      else if (raising && (k === 'arrowdown' || k === 'arrowleft')) setAmount((v) => Math.max(legal.minTo, v - state.bigBlind));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!prompt || !legal) {
    const acting = state.toAct !== null ? state.seats[state.toAct] : null;
    const me = state.seats.find((s) => s.isMe);
    let text = '';
    if (state.status === 'match-over') text = '';
    else if (state.status === 'out') text = "You're out of chips. Watching the rest.";
    else if (acting && !acting.isMe) text = `${acting.name} is thinking…`;
    else if (me?.folded) text = 'You folded. Next hand soon.';
    return (
      <div className="action-bar waiting" aria-live="polite">
        <span className="waiting-text">{text}</span>
      </div>
    );
  }

  const verb = legal.aggressiveVerb === 'bet' ? 'Bet' : 'Raise';
  return (
    <div className="action-bar" role="group" aria-label="Your move">
      {prompt.deadline !== null && <ShotClock key={prompt.startedAt} deadline={prompt.deadline} />}
      {raising && (
        <div className="raise-panel panel">
          <div className="raise-amount">
            <span className="eyebrow">{verb} to</span>
            <span className="num neon-sun">{fmt(amount)}</span>
          </div>
          <input
            type="range"
            min={legal.minTo}
            max={legal.maxTo}
            step={1}
            value={amount}
            aria-label={`${verb} amount`}
            onChange={(e) => setAmount(Number(e.target.value))}
          />
          <div className="presets">
            {presets.map(([label, v]) => (
              <button key={label} type="button" className={`btn small ghost${amount === v ? ' on' : ''}`} onClick={() => setAmount(v)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && <div className="action-error" role="alert">{error}</div>}
      <div className="buttons">
        {raising ? (
          <>
            <button type="button" className="btn ghost" onClick={() => setRaising(false)}>
              Back
            </button>
            <button type="button" className="btn solid wide" onClick={confirmRaise}>
              {amount >= legal.maxTo ? `All in ${fmt(legal.maxTo)}` : `${verb} ${fmt(amount)}`}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn magenta" onClick={fold}>
              {confirmFold ? 'Fold? Tap again' : 'Fold'}
            </button>
            <button type="button" className="btn" onClick={checkCall}>
              {legal.canCheck ? 'Check' : `Call ${fmt(legal.toCall)}${legal.callIsAllIn ? ' · all in' : ''}`}
            </button>
            {legal.canBetOrRaise && (
              <button type="button" className="btn solid" onClick={openRaise}>
                {legal.minTo >= legal.maxTo ? `All in ${fmt(legal.maxTo)}` : verb}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The clock stays out of the way until the last few seconds of your turn. */
export const SHOT_CLOCK_VISIBLE_MS = 5000;

function ShotClock({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, deadline - now);
  const showing = left <= SHOT_CLOCK_VISIBLE_MS;
  const seconds = Math.ceil(left / 1000);
  // The space is always kept, so nothing on screen jumps when the clock appears.
  return (
    <div className={`shot-clock${showing ? ' showing' : ''}`} aria-hidden={!showing}>
      <div className="fuse" style={{ width: `${showing ? (left / SHOT_CLOCK_VISIBLE_MS) * 100 : 100}%` }} />
      <span className="num">{showing ? seconds : ''}</span>
      {/* Said once, when it appears. */}
      <span className="visually-hidden" aria-live="assertive">
        {showing ? `${Math.ceil(SHOT_CLOCK_VISIBLE_MS / 1000)} seconds left to act` : ''}
      </span>
    </div>
  );
}
