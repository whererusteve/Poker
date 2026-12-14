import { useState, type ReactNode } from 'react';
import { cardToString } from '@poker/engine';
import type { DisplayState, VerifiedHand } from '../game/display';
import { useSettings, type Settings } from '../settings';
import { CardView } from './Card';

/** A panel that slides over the table. Escape or the close button shuts it. */
export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="drawer-scrim" onClick={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()} role="presentation">
      <section className="drawer panel" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="drawer-head">
          <h2>{title}</h2>
          <button type="button" className="btn icon ghost" onClick={onClose} aria-label="Close" autoFocus>
            ✕
          </button>
        </header>
        <div className="drawer-body">{children}</div>
      </section>
    </div>
  );
}

// ── Verify this hand ─────────────────────────────────────────────────────

export function VerifyPanel({ state, onClose }: { state: DisplayState; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(state.history[0]?.handId ?? null);
  return (
    <Drawer title="Verify the deal" onClose={onClose}>
      <p className="note">
        Before each hand the dealer locks in a fingerprint of its secret seed. After the hand it reveals the seed, and
        anyone can re-shuffle from it to check every card. In single-player the reveal happens as soon as the hand ends.
      </p>
      {state.commitment && (
        <div className="commit">
          <span className="eyebrow">This hand&apos;s fingerprint</span>
          <code>{state.commitment}</code>
        </div>
      )}
      {state.history.length === 0 && <p className="note">No finished hands yet.</p>}
      <ul className="verify-list">
        {state.history.map((h) => (
          <VerifyItem key={h.handId} h={h} open={open === h.handId} onToggle={() => setOpen(open === h.handId ? null : h.handId)} />
        ))}
      </ul>
    </Drawer>
  );
}

function VerifyItem({ h, open, onToggle }: { h: VerifiedHand; open: boolean; onToggle: () => void }) {
  const [copied, setCopied] = useState(false);
  const command =
    `python3 scripts/verify_deal.py --server-seed ${h.fairness.serverSeed}` +
    h.fairness.clientSeeds.map((c) => ` --client-seed ${c}`).join('') +
    ` --hand-id ${h.fairness.handId} --commitment ${h.fairness.commitment} --cards "${h.dealt.map(cardToString).join(' ')}"`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <li className={`verify-item${open ? ' open' : ''}`}>
      <button type="button" className="verify-row" onClick={onToggle} aria-expanded={open}>
        <span className={`tick ${h.result.ok ? 'ok' : 'bad'}`} aria-hidden="true">{h.result.ok ? '✔' : '✘'}</span>
        <span className="verify-title">
          <span className="num">Hand {h.handNumber}</span>
          <span className="verify-sum">{h.summary}</span>
        </span>
        <span className="verify-state">{h.result.ok ? 'Verified' : 'Failed'}</span>
      </button>
      {open && (
        <div className="verify-detail">
          <dl>
            <dt>Fingerprint, shown before the hand</dt>
            <dd><code>{h.fairness.commitment}</code></dd>
            <dt>Secret seed, revealed after</dt>
            <dd><code>{h.fairness.serverSeed}</code></dd>
            <dt>Your device&apos;s seed</dt>
            <dd><code>{h.fairness.clientSeeds.join(', ')}</code></dd>
            <dt>Every card dealt, in order (hole cards, burns, board)</dt>
            <dd className="dealt">
              {h.dealt.map((c, i) => (
                <CardView key={i} card={c} size="xs" />
              ))}
            </dd>
          </dl>
          {!h.result.ok && <p className="bad-note">{h.result.detail}</p>}
          <button type="button" className="btn small ghost" onClick={copy}>
            {copied ? 'Copied' : 'Copy the check-it-yourself command'}
          </button>
        </div>
      )}
    </li>
  );
}

// ── Hand log ─────────────────────────────────────────────────────────────

export function LogPanel({ state, onClose }: { state: DisplayState; onClose: () => void }) {
  return (
    <Drawer title="Hand log" onClose={onClose}>
      <ol className="log-list">
        {[...state.log].reverse().map((l) => (
          <li key={l.id}>{l.text}</li>
        ))}
      </ol>
    </Drawer>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [s, set] = useSettings();
  return (
    <Drawer title="Settings" onClose={onClose}>
      <div className="settings">
        <Toggle label="Four-colour deck" hint="Blue diamonds and green clubs" value={s.fourColorDeck} onChange={(v) => set({ fourColorDeck: v })} />
        <Toggle label="Reduce motion" hint="No shake, flicker or sliding" value={s.reduceMotion} onChange={(v) => set({ reduceMotion: v })} />
        <Toggle label="Low effects" hint="Less glow, for older phones" value={s.lowEffects} onChange={(v) => set({ lowEffects: v })} />
        <Toggle label="Scanlines" hint="The faint CRT lines" value={s.scanlines} onChange={(v) => set({ scanlines: v })} />
        <Choice<Settings['textSize']>
          label="Text size"
          value={s.textSize}
          options={[['normal', 'Normal'], ['large', 'Large'], ['larger', 'Larger']]}
          onChange={(v) => set({ textSize: v })}
        />
        <Choice<Settings['gameSpeed']>
          label="Game speed"
          value={s.gameSpeed}
          options={[['relaxed', 'Relaxed'], ['normal', 'Normal'], ['fast', 'Fast']]}
          onChange={(v) => set({ gameSpeed: v })}
        />
        <Choice<string>
          label="Shot clock"
          value={String(s.shotClock)}
          options={[['0', 'Off'], ['30', '30 s'], ['15', '15 s']]}
          onChange={(v) => set({ shotClock: Number(v) as Settings['shotClock'] })}
        />
      </div>
      <div className="deck-preview" aria-hidden="true">
        <CardView card={48} size="sm" />
        <CardView card={45} size="sm" />
        <CardView card={42} size="sm" />
        <CardView card={39} size="sm" />
      </div>
    </Drawer>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting">
      <span>
        <span className="setting-label">{label}</span>
        <span className="setting-hint">{hint}</span>
      </span>
      <input type="checkbox" role="switch" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="setting" role="radiogroup" aria-label={label}>
      <span className="setting-label">{label}</span>
      <span className="segmented">
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </span>
    </div>
  );
}
