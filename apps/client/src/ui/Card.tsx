import type { Card } from '@poker/engine';
import { cardLabel } from '../game/display';

const SUIT_NAMES = ['clubs', 'diamonds', 'hearts', 'spades'];

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

/**
 * One playing card. Faces stay bright and clean so they're easy to read; the
 * neon only touches the edge (plan §5.2). Suit colours follow the four-colour
 * setting through CSS.
 */
export function CardView({
  card,
  size = 'md',
  dim = false,
  deal = false,
  flip = false,
  style,
}: {
  card: Card | null;
  size?: CardSize;
  dim?: boolean;
  deal?: boolean;
  flip?: boolean;
  style?: React.CSSProperties;
}) {
  if (card === null) {
    return <div className={`card back ${size}${deal ? ' deal' : ''}`} style={style} aria-label="Face-down card" role="img" />;
  }
  const l = cardLabel(card);
  const name = `${l.rank === '10' ? 'Ten' : l.rank} of ${SUIT_NAMES[l.suitIndex]}`;
  return (
    <div
      className={`card face ${size} suit-${l.suitIndex}${dim ? ' dim' : ''}${deal ? ' deal' : ''}${flip ? ' flip' : ''}`}
      style={style}
      role="img"
      aria-label={name}
    >
      <span className="corner">
        <span className="rank">{l.rank}</span>
        <span className="pip">{l.suit}</span>
      </span>
      <span className="center-pip">{l.suit}</span>
    </div>
  );
}
