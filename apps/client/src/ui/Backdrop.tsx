/**
 * The synthwave scene behind everything: night sky, stars, a striped sun on
 * the horizon and a glowing grid floor rolling toward you. `hype` speeds the
 * grid up and pulses the sun (used during all-ins).
 */
const STARS = Array.from({ length: 46 }, (_, i) => {
  // Fixed positions, so the sky doesn't jump between renders.
  const x = (i * 73.13) % 100;
  const y = (i * 37.7) % 52;
  const size = i % 7 === 0 ? 3 : 2;
  const opacity = 0.35 + ((i * 13) % 50) / 100;
  return { x, y, size, opacity };
});

export function Backdrop({ hype = false }: { hype?: boolean }) {
  return (
    <div className={`backdrop${hype ? ' hype' : ''}`} aria-hidden="true">
      <div className="sky" />
      {STARS.map((s, i) => (
        <div key={i} className="star" style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.size, height: s.size, opacity: s.opacity }} />
      ))}
      <div className="sun" />
      <div className="horizon" />
      <div className="floor">
        <div className="grid" />
        <div className="floor-fade" />
      </div>
    </div>
  );
}
