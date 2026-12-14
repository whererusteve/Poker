import { useMemo, useState } from 'react';
import { CONTENT, type BotProfile, type Speed } from './content';
import type { MatchSetup } from './game/controller';
import { SettingsProvider } from './settings';
import { LadderFlow } from './ui/Ladder';
import { MatchScreen } from './ui/MatchScreen';
import { SettingsPanel } from './ui/Panels';
import { ContentProblems, DuelSetup, FairScreen, SngResult, SngSetup, TitleScreen, VsScreen } from './ui/Screens';

type Route =
  | { to: 'title' }
  | { to: 'sng-setup' }
  | { to: 'sng'; players: number; speed: Speed; round: number }
  | { to: 'duel-setup' }
  | { to: 'duel-vs'; bot: BotProfile }
  | { to: 'duel'; bot: BotProfile; round: number }
  | { to: 'ladder' }
  | { to: 'fair' };

export function App() {
  return (
    <SettingsProvider>
      <Routes />
      <div className="scanlines" aria-hidden="true" />
    </SettingsProvider>
  );
}

function shuffled<T>(items: readonly T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)); // seating order only; the deck uses the secure shuffle
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function Routes() {
  const [route, setRoute] = useState<Route>({ to: 'title' });
  const [showSettings, setShowSettings] = useState(false);
  const home = () => setRoute({ to: 'title' });

  if (!CONTENT.ok) return <ContentProblems problems={CONTENT.problems} />;
  const { bots, ladder } = CONTENT.content;

  let screen: React.ReactNode;
  switch (route.to) {
    case 'title':
      screen = (
        <TitleScreen
          onPick={(where) => {
            if (where === 'settings') setShowSettings(true);
            else if (where === 'ladder') setRoute({ to: 'ladder' });
            else if (where === 'sng') setRoute({ to: 'sng-setup' });
            else if (where === 'duel') setRoute({ to: 'duel-setup' });
            else setRoute({ to: 'fair' });
          }}
        />
      );
      break;
    case 'sng-setup':
      screen = <SngSetup onBack={home} onStart={(players, speed) => setRoute({ to: 'sng', players, speed, round: 1 })} />;
      break;
    case 'sng':
      screen = <SngMatch key={route.round} players={route.players} speed={route.speed} bots={bots} onMenu={home} onAgain={() => setRoute({ ...route, round: route.round + 1 })} />;
      break;
    case 'duel-setup':
      screen = <DuelSetup bots={bots} onBack={home} onPick={(bot) => setRoute({ to: 'duel-vs', bot })} />;
      break;
    case 'duel-vs':
      screen = <VsScreen bot={route.bot} onGo={() => setRoute({ to: 'duel', bot: route.bot, round: 1 })} />;
      break;
    case 'duel':
      screen = (
        <DuelMatch
          key={route.round}
          bot={route.bot}
          onMenu={home}
          onAgain={() => setRoute({ to: 'duel-vs', bot: route.bot })}
        />
      );
      break;
    case 'ladder':
      screen = <LadderFlow ladder={ladder} bots={bots} onExit={home} />;
      break;
    case 'fair':
      screen = <FairScreen onBack={home} />;
      break;
  }

  return (
    <>
      {screen}
      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
    </>
  );
}

function SngMatch({ players, speed, bots, onMenu, onAgain }: { players: number; speed: Speed; bots: BotProfile[]; onMenu: () => void; onAgain: () => void }) {
  const setup = useMemo<MatchSetup>(() => {
    const picks: BotProfile[] = [];
    while (picks.length < players - 1) picks.push(...shuffled(bots));
    return {
      kind: 'sng',
      contestants: [{ profile: null, name: 'You' }, ...picks.slice(0, players - 1).map((b) => ({ profile: b, name: b.name }))],
      startingStack: 1500,
      speed,
    };
  }, [players, speed, bots]);
  return (
    <MatchScreen
      setup={setup}
      title={`Sit & Go · ${speed}`}
      onLeave={onMenu}
      renderOver={(result) => <SngResult result={result} onAgain={onAgain} onMenu={onMenu} />}
    />
  );
}

function DuelMatch({ bot, onMenu, onAgain }: { bot: BotProfile; onMenu: () => void; onAgain: () => void }) {
  const setup = useMemo<MatchSetup>(
    () => ({
      kind: 'duel',
      contestants: [{ profile: null, name: 'You' }, { profile: bot, name: bot.name }],
      startingStack: 1500,
      speed: 'normal',
    }),
    [bot],
  );
  return (
    <MatchScreen
      setup={setup}
      title={`Heads-Up · ${bot.name}`}
      onLeave={onMenu}
      renderOver={(result) => <SngResult result={result} onAgain={onAgain} onMenu={onMenu} />}
    />
  );
}
