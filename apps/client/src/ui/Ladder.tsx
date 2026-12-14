import { useEffect, useMemo, useRef, useState } from 'react';
import type { BotProfile, Ladder } from '../content/content';
import type { MatchSetup } from '../game/controller';
import { MatchScreen } from './MatchScreen';
import { Screen, VsScreen, initials } from './Screens';

/**
 * The Arcade Ladder: a run of heads-up boss matches. Lose and you get
 * CONTINUE? with a fresh stack; the continues you use are counted.
 * Progress is saved on this device.
 */
interface Progress {
  rung: number;
  continues: number;
  best: number;
  champion: boolean;
}

const KEY = 'poker.ladder.v1';

function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { rung: 0, continues: 0, best: 0, champion: false, ...(JSON.parse(raw) as Partial<Progress>) };
  } catch {
    // Storage blocked: the ladder still works, it just won't be remembered.
  }
  return { rung: 0, continues: 0, best: 0, champion: false };
}

function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // ignore
  }
}

type Stage = 'map' | 'vs' | 'match' | 'won' | 'continue' | 'champion';

export function LadderFlow({ ladder, bots, onExit }: { ladder: Ladder; bots: BotProfile[]; onExit: () => void }) {
  const [progress, setProgress] = useState<Progress>(loadProgress);
  const [stage, setStage] = useState<Stage>('map');
  const [attempt, setAttempt] = useState(0);
  const byId = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);

  const rung = Math.min(progress.rung, ladder.rungs.length - 1);
  const boss = byId.get(ladder.rungs[rung]!.boss)!;

  useEffect(() => saveProgress(progress), [progress]);

  const setup = useMemo<MatchSetup>(
    () => ({
      kind: 'ladder',
      contestants: [
        { profile: null, name: 'You' },
        { profile: boss, name: boss.name },
      ],
      startingStack: ladder.startingStack,
      speed: ladder.rungs[rung]!.blinds,
    }),
    // `attempt` is in the list on purpose: a new attempt deals a brand-new match.
    [boss, rung, attempt, ladder.startingStack],
  );

  if (stage === 'vs') {
    return <VsScreen bot={boss} caption={`Round ${rung + 1} of ${ladder.rungs.length}`} onGo={() => setStage('match')} />;
  }

  if (stage === 'match') {
    return (
      <MatchScreen
        setup={setup}
        title={`Arcade Ladder · Round ${rung + 1}`}
        onLeave={() => setStage('map')}
        renderOver={(result) =>
          result.outcome === 'win' ? (
            <div className="overlay-card panel result">
              <h2 className="big-splash win">K.O.!</h2>
              <p>You beat {boss.name}.</p>
              <button
                type="button"
                className="btn sun"
                autoFocus
                onClick={() => {
                  const next = rung + 1;
                  if (next >= ladder.rungs.length) {
                    setProgress((p) => ({ ...p, rung: 0, best: ladder.rungs.length, champion: true }));
                    setStage('champion');
                  } else {
                    setProgress((p) => ({ ...p, rung: next, best: Math.max(p.best, next) }));
                    setAttempt((a) => a + 1);
                    setStage('vs');
                  }
                }}
              >
                {rung + 1 >= ladder.rungs.length ? 'Claim your title' : 'Next boss'}
              </button>
            </div>
          ) : (
            <ContinueCard
              continues={progress.continues}
              onContinue={() => {
                setProgress((p) => ({ ...p, continues: p.continues + 1 }));
                setAttempt((a) => a + 1);
                setStage('vs');
              }}
              onGiveUp={() => {
                setProgress((p) => ({ ...p, rung: 0, continues: 0 }));
                setStage('map');
              }}
            />
          )
        }
      />
    );
  }

  if (stage === 'champion') {
    return (
      <Screen className="champion">
        <div className="setup panel">
          <div className="eyebrow">Ladder complete</div>
          <h2 className="ring-name champion-title">{ladder.title}</h2>
          <p>Continues used: <span className="num">{progress.continues}</span></p>
          <button type="button" className="btn sun" autoFocus onClick={() => {
            setProgress((p) => ({ ...p, continues: 0 }));
            setStage('map');
          }}>
            Back to the ladder
          </button>
        </div>
      </Screen>
    );
  }

  return (
    <Screen>
      <div className="setup panel wide">
        <h2 className="neon-sun">Arcade Ladder</h2>
        <p className="note">
          Beat every boss, heads-up, to earn the title. Bust and you can continue.
          {progress.champion && ' You have beaten the ladder before.'}
        </p>
        <ol className="ladder">
          {[...ladder.rungs].reverse().map((r, revIndex) => {
            const i = ladder.rungs.length - 1 - revIndex;
            const b = byId.get(r.boss)!;
            const state = i < rung ? 'beaten' : i === rung ? 'current' : 'locked';
            return (
              <li key={`${r.boss}-${i}`} className={`rung ${state} color-${b.color}`}>
                <span className="rung-no num">{i + 1}</span>
                <span className="avatar small" aria-hidden="true">{initials(b.name)}</span>
                <span className="rung-name">{b.name}</span>
                <span className="rung-tag">{state === 'beaten' ? 'Beaten' : state === 'current' ? 'Next' : r.blinds}</span>
              </li>
            );
          })}
        </ol>
        <p className="note small">
          Continues used this run: <span className="num">{progress.continues}</span>
        </p>
        <div className="row">
          <button type="button" className="btn ghost" onClick={onExit}>
            Back
          </button>
          <button type="button" className="btn sun" onClick={() => setStage('vs')} autoFocus>
            Fight {boss.name}
          </button>
        </div>
      </div>
    </Screen>
  );
}

function ContinueCard({ continues, onContinue, onGiveUp }: { continues: number; onContinue: () => void; onGiveUp: () => void }) {
  const [count, setCount] = useState(10);
  const giveUp = useRef(onGiveUp);
  giveUp.current = onGiveUp;
  useEffect(() => {
    if (count <= 0) {
      giveUp.current();
      return;
    }
    const t = setTimeout(() => setCount((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [count]);
  return (
    <div className="overlay-card panel result continue">
      <h2 className="big-splash">CONTINUE?</h2>
      <div className="countdown num" aria-live="polite">{count}</div>
      <p className="note">Credits used: <span className="num">{continues}</span></p>
      <div className="row">
        <button type="button" className="btn ghost" onClick={onGiveUp}>
          Give up
        </button>
        <button type="button" className="btn sun" onClick={onContinue} autoFocus>
          Continue
        </button>
      </div>
    </div>
  );
}
