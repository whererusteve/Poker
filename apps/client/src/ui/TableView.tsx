import { useEffect, useRef, useState } from 'react';
import type { Banner as BannerState, DisplaySeat, DisplayState } from '@poker/game';
import { CardView } from './Card';

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * Where each seat sits, as percentages of the table area. You're always at the
 * bottom; the others go round clockwise, like a real table.
 */
// Seats sit on an ellipse around the felt. You are always at the bottom;
// everyone else follows clockwise. CY is the ellipse's centre, a touch below
// halfway so the top seat clears the header bar. At big tables the seats
// either side of you are spread away from you, so nobody covers your cards.
const CY = 51;
function seatPosition(i: number, n: number, mine: number) {
  const k = (i - mine + n) % n;
  let angle = Math.PI / 2;
  if (k > 0 && n === 2) angle = (3 * Math.PI) / 2;
  else if (k > 0) {
    const gap = Math.max((2 * Math.PI) / n, 1.0);
    angle = Math.PI / 2 + gap + ((k - 1) * (2 * Math.PI - 2 * gap)) / (n - 2);
  }
  return { x: 50 + 38 * Math.cos(angle), y: CY + 39 * Math.sin(angle), angle };
}

function initials(name: string): string {
  const words = name.replace(/^the\s+/i, '').split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
}

export function TableView({ state }: { state: DisplayState }) {
  const n = state.seats.length;
  const mine = Math.max(0, state.seats.findIndex((s) => s.isMe));
  const shake = useShake(state.shake);

  return (
    <div className={`table-area${shake ? ' shake' : ''}`}>
      <div className="felt">
        <div className="felt-spot" />
        <div className="pot" aria-live="off">
          {state.pot + state.seats.reduce((a, s) => a + s.bet, 0) > 0 ? (
            <>
              <span className="eyebrow">Pot</span> <span className="num">{fmt(state.pot + state.seats.reduce((a, s) => a + s.bet, 0))}</span>
            </>
          ) : null}
        </div>
        <div className="board">
          {[0, 1, 2, 3, 4].map((i) => {
            const card = state.board[i];
            return card === undefined ? (
              <div key={`slot-${i}`} className="card slot md" />
            ) : (
              <CardView key={`${state.handId}-${i}`} card={card} size="md" flip />
            );
          })}
        </div>
      </div>

      {state.seats.map((seat) => {
        const p = seatPosition(seat.index, n, mine);
        return <SeatView key={seat.index} seat={seat} x={p.x} y={p.y} state={state} />;
      })}

      {state.seats.map((seat) => {
        if (seat.bet <= 0) return null;
        const p = seatPosition(seat.index, n, mine);
        const f = 0.55;
        return (
          <div key={`bet-${seat.index}`} className="bet" style={{ left: `${50 + (p.x - 50) * f}%`, top: `${CY + (p.y - CY) * f}%` }}>
            <span className="chip" aria-hidden="true" />
            <span className="num">{fmt(seat.bet)}</span>
          </div>
        );
      })}

      {state.button !== null && (() => {
        const p = seatPosition(state.button, n, mine);
        const a = p.angle + 0.42;
        return (
          <div className="dealer-button" style={{ left: `${50 + 30 * Math.cos(a)}%`, top: `${CY + 29 * Math.sin(a)}%` }} aria-label="Dealer button">
            D
          </div>
        );
      })()}

      <Banner banner={state.banner} />
    </div>
  );
}

function SeatView({ seat, x, y, state }: { seat: DisplaySeat; x: number; y: number; state: DisplayState }) {
  const acting = state.toAct === seat.index;
  const color = seat.profile?.color ?? 'cyan';
  const classes = [
    'seat',
    `color-${color}`,
    seat.isMe ? 'me' : '',
    acting ? 'acting' : '',
    seat.folded ? 'folded' : '',
    seat.busted ? 'busted' : '',
    seat.joining ? 'joining' : '',
    seat.winner ? 'winner' : '',
    y < 30 ? 'top' : '',
  ].filter(Boolean).join(' ');

  const showCards = seat.cards !== null || seat.hasCards;
  const size = seat.isMe ? 'lg' : 'sm';
  const label = seat.isMe ? 'You' : seat.name;

  return (
    <div className={classes} style={{ left: `${x}%`, top: `${y}%` }} aria-label={`${label}, ${fmt(seat.stack)} chips${seat.folded ? ', folded' : ''}${seat.busted ? ', out' : ''}${seat.joining ? ', joins next hand' : ''}`}>
      {seat.bubble && (
        <div key={seat.bubble.id} className="bubble" role="status">
          {seat.bubble.text}
        </div>
      )}
      {showCards && !seat.busted && (
        <div className="hole">
          {(seat.cards ?? [null, null]).map((c, i) => (
            <CardView key={`${state.handId}-${i}-${c === null ? 'b' : 'f'}`} card={c} size={size} dim={seat.folded} deal={c === null || seat.isMe} flip={c !== null && !seat.isMe} style={{ animationDelay: `${i * 90}ms` }} />
          ))}
        </div>
      )}
      <div className="plate">
        <div className="avatar" aria-hidden="true">
          {seat.isMe ? 'YOU' : initials(seat.name)}
        </div>
        <div className="who">
          <div className="name">{label}</div>
          <div className="stack num">{seat.busted ? 'OUT' : fmt(seat.stack)}</div>
        </div>
      </div>
      {seat.action && !seat.busted && <div className={`action-tag ${seat.action.kind}`}>{seat.action.label}</div>}
      {seat.joining && !seat.action && <div className="action-tag joining">NEXT HAND</div>}
      {seat.equity !== null && (
        <div className="equity" aria-label={`${Math.round(seat.equity * 100)} percent to win`}>
          <div className="equity-bar" style={{ width: `${seat.equity * 100}%` }} />
          <span className="num">{Math.round(seat.equity * 100)}%</span>
        </div>
      )}
      {seat.handLabel && <div className={`hand-label${seat.winner ? ' won' : ''}`}>{seat.handLabel}</div>}
      {seat.winner && seat.won > 0 && <div className="won-amount num">+{fmt(seat.won)}</div>}
    </div>
  );
}

function Banner({ banner }: { banner: BannerState | null }) {
  if (!banner) return null;
  return (
    <div key={banner.id} className={`banner ${banner.kind}`} role="status">
      <div className="banner-text">{banner.text}</div>
      {banner.sub && <div className="banner-sub">{banner.sub}</div>}
    </div>
  );
}

/** True for a moment each time `count` goes up. */
function useShake(count: number): boolean {
  const [on, setOn] = useState(false);
  const first = useRef(count);
  useEffect(() => {
    if (count === first.current) return;
    setOn(true);
    const t = setTimeout(() => setOn(false), 450);
    return () => clearTimeout(t);
  }, [count]);
  return on;
}
