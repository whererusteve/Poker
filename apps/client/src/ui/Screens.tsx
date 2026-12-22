import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BotProfile, Content, Speed } from '@poker/game';
import type { MatchResult } from '@poker/game';
import { HANDS_PER_LEVEL } from '@poker/game';
import { Backdrop } from './Backdrop';

const fmt = (n: number) => n.toLocaleString('en-US');
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

export function Screen({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`screen ${className}`}>
      <Backdrop />
      <div className="screen-inner">{children}</div>
    </div>
  );
}

// ── Title ────────────────────────────────────────────────────────────────

export function TitleScreen({
  onPick,
  rejoin = null,
  offerApp = false,
}: {
  onPick: (where: 'ladder' | 'sng' | 'duel' | 'online' | 'rejoin' | 'settings' | 'fair' | 'get-app') => void;
  /** A table this device still has a seat at. */
  rejoin?: string | null;
  /** Show "Get the app": not when it's already installed or downloaded. */
  offerApp?: boolean;
}) {
  return (
    <Screen className="title-screen">
      <h1 className="logo">
        <span className="logo-top neon-c">No-Limit</span>
        <span className="logo-main">HOLD&apos;EM</span>
      </h1>
      <nav className="menu" aria-label="Main menu">
        {rejoin && (
          <button type="button" className="btn solid big" onClick={() => onPick('rejoin')}>
            Back to table {rejoin}
          </button>
        )}
        <button type="button" className="btn sun big" onClick={() => onPick('ladder')}>
          Arcade Ladder
        </button>
        <button type="button" className="btn big" onClick={() => onPick('sng')}>
          Quick Sit &amp; Go
        </button>
        <button type="button" className="btn magenta big" onClick={() => onPick('duel')}>
          Heads-Up Duel
        </button>
        <button type="button" className="btn big" onClick={() => onPick('online')}>
          Play with Friends
        </button>
        <div className="menu-row">
          <button type="button" className="btn ghost" onClick={() => onPick('fair')}>
            How the deal works
          </button>
          <button type="button" className="btn ghost" onClick={() => onPick('settings')}>
            Settings
          </button>
        </div>
        {offerApp && (
          <button type="button" className="btn ghost" onClick={() => onPick('get-app')}>
            Get the app
          </button>
        )}
      </nav>
      <p className="fineprint">Play chips only. Nothing to buy, nothing to cash out.</p>
    </Screen>
  );
}

// ── Sit & Go setup ───────────────────────────────────────────────────────

export function SngSetup({ onStart, onBack }: { onStart: (players: number, speed: Speed) => void; onBack: () => void }) {
  const [players, setPlayers] = useState(6);
  const [speed, setSpeed] = useState<Speed>('normal');
  return (
    <Screen>
      <div className="setup panel">
        <h2 className="neon-c">Quick Sit &amp; Go</h2>
        <p className="note">Everyone starts with 1,500 chips. Last one with chips wins.</p>
        <div className="field">
          <span className="eyebrow">Players</span>
          <div className="stepper">
            <button type="button" className="btn icon" aria-label="Fewer players" onClick={() => setPlayers((p) => Math.max(2, p - 1))} disabled={players <= 2}>
              −
            </button>
            <span className="num big-num" aria-live="polite">{players}</span>
            <button type="button" className="btn icon" aria-label="More players" onClick={() => setPlayers((p) => Math.min(9, p + 1))} disabled={players >= 9}>
              +
            </button>
          </div>
        </div>
        <div className="field">
          <span className="eyebrow">Blinds</span>
          <div className="segmented" role="radiogroup" aria-label="Blind speed">
            {(['normal', 'turbo', 'hyper'] as const).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={speed === s} className={speed === s ? 'on' : ''} onClick={() => setSpeed(s)}>
                {s[0]!.toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
          <p className="note small">Blinds go up every {HANDS_PER_LEVEL[speed]} hands.</p>
        </div>
        <div className="row">
          <button type="button" className="btn ghost" onClick={onBack}>
            Back
          </button>
          <button type="button" className="btn sun" onClick={() => onStart(players, speed)}>
            Deal me in
          </button>
        </div>
      </div>
    </Screen>
  );
}

// ── Heads-up: pick your opponent ─────────────────────────────────────────

export function DuelSetup({ bots, onPick, onBack }: { bots: BotProfile[]; onPick: (bot: BotProfile) => void; onBack: () => void }) {
  return (
    <Screen>
      <div className="setup panel wide">
        <h2 className="neon-m">Heads-Up Duel</h2>
        <p className="note">One on one. Pick your opponent.</p>
        <ul className="bot-grid">
          {bots.map((b) => (
            <li key={b.id}>
              <button type="button" className={`bot-card color-${b.color}`} onClick={() => onPick(b)}>
                <span className="avatar" aria-hidden="true">{initials(b.name)}</span>
                <span className="bot-name">{b.name}</span>
                {b.bio && <span className="bot-bio">{b.bio}</span>}
                <span className="skill" aria-label={`Skill ${Math.round(b.play.skill * 5)} out of 5`}>
                  {'★'.repeat(Math.max(1, Math.round(b.play.skill * 5)))}
                  <span className="dim">{'★'.repeat(5 - Math.max(1, Math.round(b.play.skill * 5)))}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="row">
          <button type="button" className="btn ghost" onClick={onBack}>
            Back
          </button>
        </div>
      </div>
    </Screen>
  );
}

export function initials(name: string): string {
  const words = name.replace(/^the\s+/i, '').split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
}

// ── VS intro ─────────────────────────────────────────────────────────────

export function VsScreen({ bot, caption, onGo }: { bot: BotProfile; caption?: string; onGo: () => void }) {
  const go = useRef(onGo);
  go.current = onGo;
  useEffect(() => {
    const t = setTimeout(() => go.current(), 3200);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') go.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <div className="vs-screen" onClick={onGo} role="button" tabIndex={0} aria-label={`You versus ${bot.name}. Tap to start.`}>
      <Backdrop hype />
      <div className="vs-side you">
        <span className="vs-avatar color-cyan">YOU</span>
        <span className="vs-name neon-c">YOU</span>
      </div>
      <div className="vs-mark">VS</div>
      <div className={`vs-side them color-${bot.color}`}>
        <span className="vs-avatar">{initials(bot.name)}</span>
        <span className="vs-name ring-name">{bot.ringName}</span>
        {bot.bio && <span className="vs-bio">{bot.bio}</span>}
      </div>
      {caption && <div className="vs-caption eyebrow">{caption}</div>}
      <div className="vs-hint">Tap to start</div>
    </div>
  );
}

// ── Results ─────────────────────────────────────────────────────────────

export function SngResult({ result, onAgain, onMenu }: { result: MatchResult; onAgain: () => void; onMenu: () => void }) {
  const won = result.outcome === 'win';
  return (
    <div className="overlay-card panel result">
      <h2 className={won ? 'big-splash win' : 'big-splash'}>{won ? 'YOU WIN!' : `${ordinal(result.place)} of ${result.of}`}</h2>
      <p>{won ? 'Every chip on the table is yours.' : result.knockedOutBy ? `Knocked out by ${result.knockedOutBy}.` : 'Out of chips.'}</p>
      <dl className="stats">
        <div><dt>Hands</dt><dd className="num">{fmt(result.hands)}</dd></div>
        <div><dt>Biggest pot you won</dt><dd className="num">{fmt(result.biggestPot)}</dd></div>
      </dl>
      <div className="row">
        <button type="button" className="btn ghost" onClick={onMenu}>
          Menu
        </button>
        <button type="button" className="btn sun" onClick={onAgain} autoFocus>
          Play again
        </button>
      </div>
    </div>
  );
}

// ── Fairness explainer ──────────────────────────────────────────────────

export function FairScreen({ onBack }: { onBack: () => void }) {
  return (
    <Screen>
      <div className="setup panel wide prose">
        <h2 className="neon-c">How the deal works</h2>
        <ol>
          <li>
            <strong>A real shuffle.</strong> The whole deck is shuffled before every hand using your device&apos;s secure random
            generator, the kind used for encryption keys. Every order of the 52 cards is equally likely.
          </li>
          <li>
            <strong>Locked in before you play.</strong> Before the cards come out, the dealer shows a fingerprint of its
            secret seed. After the hand it reveals the seed.
          </li>
          <li>
            <strong>Check it yourself.</strong> Open <em>Verify the deal</em> (the ✔ at the top of the table) to see each
            hand&apos;s seed and every card it dealt. The check runs automatically, and you can copy a command that re-checks it
            with a separate program.
          </li>
          <li>
            <strong>Nobody peeks.</strong> The bots only ever see their own two cards and the table. Better bots make better
            decisions; they never get better cards.
          </li>
        </ol>
        <p className="note">The full technical write-up and a million-shuffle statistics report are in the project&apos;s docs folder.</p>
        <div className="row">
          <button type="button" className="btn" onClick={onBack} autoFocus>
            Back
          </button>
        </div>
      </div>
    </Screen>
  );
}

// ── Content problems ────────────────────────────────────────────────────

export function ContentProblems({ problems }: { problems: string[] }) {
  return (
    <Screen>
      <div className="setup panel wide">
        <h2 className="neon-m">A content file needs a fix</h2>
        <p className="note">The game couldn&apos;t read your bots or ladder file. Fix these, save, and reload:</p>
        <ul className="problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </Screen>
  );
}

export type { Content };
