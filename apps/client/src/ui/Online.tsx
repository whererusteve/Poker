import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  DEFAULT_ROOM_SETTINGS,
  HANDS_PER_LEVEL,
  MAX_SEATS,
  NAME_MAX,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SHOT_CLOCKS,
  STARTING_STACKS,
  cleanCode,
  cleanName,
  type DisplayState,
  type LobbyState,
  type RoomSettings,
} from '@poker/game';
import { browserEquity } from '../game/equity';
import { OnlineSession, saveName, savedName, savedSeat, type OnlineState } from '../net/online';
import { MatchView } from './MatchScreen';
import { Screen } from './Screens';

/**
 * Playing with friends: pick a name, open a table or join one with its code,
 * wait in the lobby, play. Everything goes through one OnlineSession.
 */
export function OnlineFlow({ joinCode, resume, onExit }: { joinCode: string | null; resume: boolean; onExit: () => void }) {
  const [session] = useState(() => new OnlineSession({ equity: browserEquity }));
  const state = useSyncExternalStore(session.subscribe, session.getState);

  useEffect(() => {
    const seat = savedSeat();
    // Coming back to a table (after a reload, or from the menu), unless a different invite was opened.
    if (seat && (resume || (joinCode !== null && joinCode === seat.code))) session.resume(seat);
    return () => session.dispose();
  }, [session, resume, joinCode]);

  const leave = () => {
    session.leave();
  };

  if (state.replaced) {
    return (
      <Screen>
        <div className="setup panel">
          <h2 className="neon-m">Opened somewhere else</h2>
          <p className="note">This seat is now open in another tab or on another device, so this one has stepped away.</p>
          <div className="row">
            <button type="button" className="btn" onClick={onExit}>
              Menu
            </button>
          </div>
        </div>
      </Screen>
    );
  }

  if (state.match) {
    const code = state.lobby?.code ?? '';
    return (
      <MatchView
        key={code}
        controller={state.match}
        title={`Table ${code}`}
        online
        onLeave={leave}
        banner={<ConnectionBanner state={state} />}
        renderOver={(_, s) => <Standings state={s} onLobby={() => session.closeMatch()} onLeave={leave} />}
      />
    );
  }

  if (state.lobby) return <Lobby session={session} state={state} lobby={state.lobby} onLeave={leave} />;
  return <OnlineHome session={session} state={state} joinCode={joinCode} onExit={onExit} />;
}

function ConnectionBanner({ state }: { state: OnlineState }) {
  if (state.connection === 'open' || state.connection === 'idle') return null;
  return (
    <div className="conn-banner" role="status">
      {state.connection === 'unavailable' ? "Can't reach the table." : 'Connection lost. Reconnecting…'}
    </div>
  );
}

// ── Name, and open or join a table ──────────────────────────────────────

function OnlineHome({ session, state, joinCode, onExit }: { session: OnlineSession; state: OnlineState; joinCode: string | null; onExit: () => void }) {
  const [name, setName] = useState(savedName);
  const [code, setCode] = useState(joinCode ?? '');
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const cleanedName = cleanName(name);
  const cleanedCode = cleanCode(code);

  useEffect(() => {
    if (state.error || state.connection === 'unavailable') setBusy(false);
  }, [state.error, state.connection]);

  useEffect(() => {
    // Put the cursor where you'll type first: your name, or (with a name saved) the code.
    if (!savedName()) nameRef.current?.focus();
    else if (!joinCode) codeRef.current?.focus();
  }, [joinCode]);

  const go = (what: 'create' | 'join') => {
    if (!cleanedName) {
      nameRef.current?.focus();
      return;
    }
    saveName(cleanedName);
    setBusy(true);
    if (what === 'create') session.create(cleanedName, DEFAULT_ROOM_SETTINGS);
    else if (cleanedCode) session.join(cleanedCode, cleanedName);
  };

  return (
    <Screen>
      <div className="setup panel online-home">
        <h2 className="neon-c">Play with Friends</h2>
        <p className="note">
          Open a private table and send your friends its code. Play chips only, and every deal can be checked when the game ends.
        </p>

        <label className="field">
          <span className="eyebrow">Your name at the table</span>
          <input
            ref={nameRef}
            className="text-input"
            value={name}
            maxLength={NAME_MAX * 2}
            autoComplete="nickname"
            enterKeyHint="next"
            placeholder="e.g. River Rat"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        {state.connection === 'unavailable' ? (
          <p className="alert" role="alert">
            Can&apos;t reach the game server from here. Online tables need the game server running: see &ldquo;Host a home game&rdquo; in the
            README.
          </p>
        ) : (
          state.error && (
            <p className="alert" role="alert">
              {state.error}
            </p>
          )
        )}

        <div className="online-choices">
          <div className="choice">
            <span className="eyebrow">New table</span>
            <button type="button" className="btn sun" disabled={busy || !cleanedName} onClick={() => go('create')}>
              Open a table
            </button>
          </div>
          <form
            className="choice"
            onSubmit={(e) => {
              e.preventDefault();
              go('join');
            }}
          >
            <label className="eyebrow" htmlFor="join-code">
              Have a code?
            </label>
            <div className="join-row">
              <input
                id="join-code"
                ref={codeRef}
                className="text-input code-input num"
                value={code}
                maxLength={ROOM_CODE_LENGTH}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="go"
                placeholder="BXT472"
                aria-describedby="code-help"
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(new RegExp(`[^${ROOM_CODE_ALPHABET}]`, 'g'), ''))}
              />
              <button type="submit" className="btn" disabled={busy || !cleanedName || !cleanedCode}>
                Join
              </button>
            </div>
            <span id="code-help" className="note small">
              Six letters and numbers, from whoever opened the table.
            </span>
          </form>
        </div>

        <div className="row">
          <button type="button" className="btn ghost" onClick={onExit}>
            Back
          </button>
        </div>
      </div>
    </Screen>
  );
}

// ── The lobby ───────────────────────────────────────────────────────────

/**
 * The address friends should use. Normally it's the one this page came from.
 * But "localhost" only means something on the computer running the server, so
 * there, ask the server for its address on the home network.
 */
function useFriendsAddress(): string {
  const here = location.origin + location.pathname;
  const [address, setAddress] = useState(here);
  useEffect(() => {
    if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
    let gone = false;
    fetch('./network.json')
      .then((r) => r.json())
      .then((n: { links?: string[] }) => {
        if (!gone && n.links?.[0]) setAddress(`${n.links[0]}/`);
      })
      .catch(() => {
        // An older server, or the development one: keep this page's address.
      });
    return () => {
      gone = true;
    };
  }, []);
  return address;
}

/** Copy text. Browsers keep the modern way for secure addresses, so a home network uses the old one. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const box = document.createElement('textarea');
    box.value = text;
    box.readOnly = true;
    box.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    return ok;
  }
}

function Lobby({ session, state, lobby, onLeave }: { session: OnlineSession; state: OnlineState; lobby: LobbyState; onLeave: () => void }) {
  const me = lobby.players.find((p) => p.you);
  const isHost = me?.host ?? false;
  const here = lobby.players.filter((p) => p.connected).length;
  const room = MAX_SEATS - here;
  const s = lobby.settings;
  const bots = Math.min(s.bots, Math.max(0, room));
  const canStart = isHost && here + bots >= 2 && lobby.status === 'lobby';
  const [copied, setCopied] = useState(false);
  const address = useFriendsAddress();
  const change = (next: Partial<RoomSettings>) => session.changeSettings({ ...s, ...next });

  const copy = async () => {
    const link = `${address}?join=${lobby.code}`;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      // Cancelled? The code is on screen anyway.
      await navigator.share({ title: "Hold'em with friends", text: `Join my table: ${lobby.code}`, url: link }).catch(() => {});
      return;
    }
    if (await copyText(link)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Screen>
      <div className="setup panel lobby">
        <ConnectionBanner state={state} />
        <div className="lobby-head">
          <span className="eyebrow">Table code</span>
          <div className="room-code num" aria-label={`Table code ${lobby.code.split('').join(' ')}`}>
            {lobby.code}
          </div>
          <button type="button" className="btn small" onClick={copy}>
            {copied ? 'Link copied ✓' : 'Copy invite link'}
          </button>
          {address.startsWith('http:') && (
            <p className="note small friends-address">
              On the same Wi-Fi, friends can also go to <strong>{address.replace(/^http:\/\/|\/$/g, '')}</strong> and type the code.
            </p>
          )}
        </div>

        <div className="field">
          <span className="eyebrow">
            At the table · {here + bots} of {MAX_SEATS} seats
          </span>
          <ul className="player-list">
            {lobby.players.map((p) => (
              <li key={p.id} className={p.connected ? '' : 'away'}>
                <span className={`dot${p.connected ? ' on' : ''}`} aria-hidden="true" />
                <span className="player-name">{p.name}</span>
                {p.you && <span className="tag">you</span>}
                {p.host && <span className="tag host">host</span>}
                {!p.connected && <span className="tag">away</span>}
              </li>
            ))}
            {bots > 0 && (
              <li className="bots">
                <span className="dot bot" aria-hidden="true" />
                <span className="player-name">
                  {bots} {bots === 1 ? 'bot' : 'bots'}
                </span>
              </li>
            )}
          </ul>
        </div>

        {isHost ? (
          <div className="lobby-settings">
            <div className="field">
              <span className="eyebrow">Bots in empty seats</span>
              <div className="stepper">
                <button type="button" className="btn icon" aria-label="Fewer bots" disabled={s.bots <= 0} onClick={() => change({ bots: s.bots - 1 })}>
                  −
                </button>
                <span className="num big-num" aria-live="polite">
                  {s.bots}
                </span>
                <button type="button" className="btn icon" aria-label="More bots" disabled={s.bots >= room} onClick={() => change({ bots: s.bots + 1 })}>
                  +
                </button>
              </div>
            </div>
            <Choice
              label="Blinds"
              value={s.speed}
              options={(['normal', 'turbo', 'hyper'] as const).map((v) => [v, v[0]!.toUpperCase() + v.slice(1)])}
              onChange={(speed) => change({ speed })}
              hint={`Up every ${HANDS_PER_LEVEL[s.speed]} hands.`}
            />
            <Choice label="Shot clock" value={s.shotClock} options={SHOT_CLOCKS.map((v) => [v, `${v}s`])} onChange={(shotClock) => change({ shotClock })} />
            <Choice
              label="Starting chips"
              value={s.startingStack}
              options={STARTING_STACKS.map((v) => [v, v.toLocaleString('en-US')])}
              onChange={(startingStack) => change({ startingStack })}
            />
          </div>
        ) : (
          <p className="note">
            {s.speed[0]!.toUpperCase() + s.speed.slice(1)} blinds · {s.shotClock}s shot clock · {s.startingStack.toLocaleString('en-US')} chips each
          </p>
        )}

        {state.error && (
          <p className="alert" role="alert">
            {state.error}
          </p>
        )}

        <div className="row">
          <button type="button" className="btn ghost" onClick={onLeave}>
            Leave table
          </button>
          {isHost ? (
            <button type="button" className="btn sun" disabled={!canStart} onClick={() => session.start()}>
              Shuffle up &amp; deal
            </button>
          ) : (
            <p className="note waiting">{lobby.status === 'playing' ? 'A game is under way.' : 'Waiting for the host to deal…'}</p>
          )}
        </div>
        {isHost && here + bots < 2 && <p className="note small">Send the code to a friend, or add a bot, to start.</p>}
      </div>
    </Screen>
  );
}

function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  hint?: string;
}) {
  return (
    <div className="field">
      <span className="eyebrow">{label}</span>
      <div className="segmented" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={String(v)} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
      {hint && <p className="note small">{hint}</p>}
    </div>
  );
}

// ── Results ─────────────────────────────────────────────────────────────

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

function Standings({ state, onLobby, onLeave }: { state: DisplayState; onLobby: () => void; onLeave: () => void }) {
  const rows = state.standings.slice().sort((a, b) => a.place - b.place);
  const winner = rows[0] ? state.seats[rows[0].seat] : null;
  const won = winner?.isMe ?? false;
  const checked = state.history.filter((h) => h.reveal);
  const allOk = checked.length > 0 && checked.every((h) => h.reveal!.ok);
  return (
    <div className="overlay-card panel result standings">
      <h2 className={won ? 'big-splash win' : 'big-splash'}>{won ? 'YOU WIN!' : `${winner?.name ?? 'Nobody'} wins`}</h2>
      <ol className="standings-list">
        {rows.map((r) => {
          const seat = state.seats[r.seat]!;
          return (
            <li key={r.seat} className={seat.isMe ? 'me' : ''}>
              <span className="num place">{ordinal(r.place)}</span>
              <span className="player-name">{seat.name}</span>
              {seat.isBot && <span className="tag">bot</span>}
            </li>
          );
        })}
      </ol>
      <p className={`note small ${allOk ? 'ok' : ''}`}>
        {checked.length === 0
          ? 'No hands to check.'
          : allOk
            ? `✔ All ${checked.length} deals checked on this device: the shuffle was fair.`
            : '✖ Some deals did not check out. Open Verify (✔ at the top) to see which.'}
      </p>
      <div className="row">
        <button type="button" className="btn ghost" onClick={onLeave}>
          Leave table
        </button>
        <button type="button" className="btn sun" onClick={onLobby} autoFocus>
          Back to the lobby
        </button>
      </div>
    </div>
  );
}
