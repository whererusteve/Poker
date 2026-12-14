import { describe, expect, it } from 'vitest';
import { CONTENT, loadContent } from '../src/content';

/**
 * These checks run on your real content files. If `npm test` fails here, the
 * message says which file, which bot and which field to fix.
 */
describe('your content files', () => {
  it('bots.yaml and ladder.yaml are valid', () => {
    if (!CONTENT.ok) throw new Error(`Content problems:\n- ${CONTENT.problems.join('\n- ')}`);
    expect(CONTENT.content.bots.length).toBeGreaterThan(0);
    expect(CONTENT.content.ladder.rungs.length).toBeGreaterThan(0);
  });
});

describe('content checker messages', () => {
  const ladder = 'title: Champ\nstartingStack: 1500\nrungs:\n  - boss: a\n    blinds: normal\n';
  const bot = (play: string, extra = '') => `bots:\n  - id: a\n    name: Ace\n    color: cyan\n    play: ${play}\n${extra}`;

  it('accepts a minimal bot', () => {
    const r = loadContent(bot('{ looseness: 0.5, aggression: 0.5, bluff: 0.1, skill: 0.5 }'), ladder);
    expect(r.ok).toBe(true);
  });

  it('explains a number out of range', () => {
    const r = loadContent(bot('{ looseness: 2, aggression: 0.5, bluff: 0.1, skill: 0.5 }'), ladder);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toContain('bots.yaml, bot #1 (Ace): "play: looseness" should be a number from 0 to 1, got 2.');
  });

  it('explains a misspelled taunt moment', () => {
    const r = loadContent(bot('{ looseness: 0.5, aggression: 0.5, bluff: 0.1, skill: 0.5 }', '    taunts:\n      helo: ["hi"]\n'), ladder);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]).toMatch(/unknown moment "helo"/);
  });

  it('explains a ladder boss that does not exist', () => {
    const r = loadContent(bot('{ looseness: 0.5, aggression: 0.5, bluff: 0.1, skill: 0.5 }'), ladder.replace('boss: a', 'boss: zed'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]).toMatch(/"boss" should be the id of a bot in bots.yaml \(a\), got "zed"/);
  });

  it('explains a tab or broken YAML', () => {
    const r = loadContent('bots:\n\t- id: a', ladder);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]).toMatch(/^bots.yaml: the file can't be read as YAML/);
  });

  it('accepts a taunt list with lines in it', () => {
    const r = loadContent(bot('{ looseness: 0.5, aggression: 0.5, bluff: 0.1, skill: 0.5 }', '    taunts:\n      hello: ["one", "two"]\n'), ladder);
    expect(r.ok && r.content.bots[0]!.taunts.hello).toEqual(['one', 'two']);
  });
});
