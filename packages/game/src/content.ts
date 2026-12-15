import { parse } from 'yaml';
import type { Personality } from '@poker/engine';

/**
 * Reads the content files in /content (bots and ladder) and checks them.
 *
 * Those files are written by hand, so every problem gets a plain-English
 * message that names the file, the bot and the field. The game shows the list
 * instead of crashing, and `npm test` runs the same checks.
 */

export const NEON_COLORS = ['magenta', 'cyan', 'orange', 'yellow', 'violet'] as const;
export type NeonColor = (typeof NEON_COLORS)[number];

export const TAUNT_MOMENTS = ['hello', 'allIn', 'bigWin', 'knockout', 'busted'] as const;
export type TauntMoment = (typeof TAUNT_MOMENTS)[number];

export const SPEEDS = ['normal', 'turbo', 'hyper'] as const;
export type Speed = (typeof SPEEDS)[number];

export interface BotProfile {
  id: string;
  name: string;
  ringName: string;
  bio: string;
  color: NeonColor;
  play: Personality;
  taunts: Record<TauntMoment, string[]>;
}

export interface LadderRung {
  boss: string;
  blinds: Speed;
}

export interface Ladder {
  title: string;
  startingStack: number;
  rungs: LadderRung[];
}

export interface Content {
  bots: BotProfile[];
  ladder: Ladder;
}

export type ContentResult = { ok: true; content: Content } | { ok: false; problems: string[] };

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const describe = (v: unknown) => (typeof v === 'string' ? `"${v}"` : v === undefined ? 'nothing' : JSON.stringify(v));

export function loadContent(botsText: string, ladderText: string): ContentResult {
  const problems: string[] = [];
  const bots = readBots(botsText, problems);
  const ladder = readLadder(ladderText, bots, problems);
  if (problems.length > 0 || !ladder) return { ok: false, problems };
  return { ok: true, content: { bots, ladder } };
}

function parseYaml(text: string, file: string, problems: string[]): unknown {
  try {
    return parse(text);
  } catch (err) {
    const message = (err as Error).message.split('\n')[0];
    problems.push(`${file}: the file can't be read as YAML. ${message} (Check for tabs, or a line with a colon that needs "quotes".)`);
    return undefined;
  }
}

function readBots(text: string, problems: string[]): BotProfile[] {
  const file = 'bots.yaml';
  const data = parseYaml(text, file, problems);
  if (data === undefined) return [];
  if (!isObject(data) || !Array.isArray(data.bots)) {
    problems.push(`${file}: expected a list called "bots:" at the top.`);
    return [];
  }
  const seen = new Set<string>();
  const out: BotProfile[] = [];
  data.bots.forEach((raw: unknown, i: number) => {
    const where = `${file}, bot #${i + 1}`;
    if (!isObject(raw)) {
      problems.push(`${where}: each bot should be a block of fields (id, name, play...).`);
      return;
    }
    const label = typeof raw.name === 'string' ? `${where} (${raw.name})` : where;
    const before = problems.length;

    const id = raw.id;
    if (typeof id !== 'string' || !/^[a-z0-9-]+$/i.test(id)) {
      problems.push(`${label}: "id" should be a short label made of letters, numbers and dashes, got ${describe(id)}.`);
    } else if (seen.has(id)) {
      problems.push(`${label}: the id "${id}" is used twice. Each bot needs its own id.`);
    } else seen.add(id);

    const text = (field: string, required: boolean): string => {
      const v = raw[field];
      if (v === undefined || v === null) {
        if (required) problems.push(`${label}: "${field}" is missing.`);
        return '';
      }
      if (typeof v !== 'string' && typeof v !== 'number') {
        problems.push(`${label}: "${field}" should be text, got ${describe(v)}.`);
        return '';
      }
      return String(v).trim();
    };
    const name = text('name', true);
    const ringName = text('ringName', false) || name.toUpperCase();
    const bio = text('bio', false);

    const color = raw.color ?? 'cyan';
    if (!NEON_COLORS.includes(color as NeonColor)) {
      problems.push(`${label}: "color" should be one of ${NEON_COLORS.join(', ')}, got ${describe(color)}.`);
    }

    const play = raw.play;
    const numbers: Partial<Personality> = {};
    if (!isObject(play)) {
      problems.push(`${label}: "play" is missing. It needs looseness, aggression, bluff and skill, each from 0 to 1.`);
    } else {
      for (const key of ['looseness', 'aggression', 'bluff', 'skill'] as const) {
        const v = play[key];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
          problems.push(`${label}: "play: ${key}" should be a number from 0 to 1, got ${describe(v)}.`);
        } else numbers[key] = v;
      }
      for (const key of Object.keys(play)) {
        if (!['looseness', 'aggression', 'bluff', 'skill'].includes(key)) {
          problems.push(`${label}: "play" has an unknown setting "${key}". The settings are looseness, aggression, bluff and skill.`);
        }
      }
    }

    const taunts = Object.fromEntries(TAUNT_MOMENTS.map((m) => [m, [] as string[]])) as Record<TauntMoment, string[]>;
    const rawTaunts = raw.taunts;
    if (rawTaunts !== undefined && rawTaunts !== null) {
      if (!isObject(rawTaunts)) {
        problems.push(`${label}: "taunts" should be a block of moments (hello, allIn, bigWin, knockout, busted).`);
      } else {
        for (const [moment, lines] of Object.entries(rawTaunts)) {
          if (!TAUNT_MOMENTS.includes(moment as TauntMoment)) {
            problems.push(`${label}: "taunts" has an unknown moment "${moment}". The moments are ${TAUNT_MOMENTS.join(', ')}.`);
            continue;
          }
          if (lines === null || lines === undefined) continue;
          const list = Array.isArray(lines) ? lines : [lines];
          list.forEach((line, k) => {
            if (typeof line !== 'string' || line.trim() === '') {
              problems.push(`${label}: taunt ${moment} #${k + 1} should be a line of text, got ${describe(line)}.`);
            } else taunts[moment as TauntMoment].push(line.trim());
          });
        }
      }
    }

    if (problems.length === before) {
      out.push({ id: id as string, name, ringName, bio, color: color as NeonColor, play: numbers as Personality, taunts });
    }
  });
  if (data.bots.length < 1 && problems.length === 0) problems.push(`${file}: there are no bots. Add at least one.`);
  return out;
}

function readLadder(text: string, bots: readonly BotProfile[], problems: string[]): Ladder | null {
  const file = 'ladder.yaml';
  const data = parseYaml(text, file, problems);
  if (data === undefined) return null;
  if (!isObject(data)) {
    problems.push(`${file}: expected "title:", "startingStack:" and "rungs:".`);
    return null;
  }
  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : null;
  if (!title) problems.push(`${file}: "title" is missing.`);
  const stack = data.startingStack;
  if (typeof stack !== 'number' || !Number.isInteger(stack) || stack < 100 || stack > 1_000_000) {
    problems.push(`${file}: "startingStack" should be a whole number from 100 to 1,000,000, got ${describe(stack)}.`);
  }
  if (!Array.isArray(data.rungs) || data.rungs.length === 0) {
    problems.push(`${file}: "rungs" should be a list with at least one boss.`);
    return null;
  }
  const ids = new Set(bots.map((b) => b.id));
  const rungs: LadderRung[] = [];
  data.rungs.forEach((raw: unknown, i: number) => {
    const where = `${file}, rung #${i + 1}`;
    if (!isObject(raw)) {
      problems.push(`${where}: each rung needs "boss:" and "blinds:".`);
      return;
    }
    const boss = raw.boss;
    if (typeof boss !== 'string' || !ids.has(boss)) {
      problems.push(`${where}: "boss" should be the id of a bot in bots.yaml (${[...ids].join(', ')}), got ${describe(boss)}.`);
    }
    const blinds = raw.blinds ?? 'normal';
    if (!SPEEDS.includes(blinds as Speed)) {
      problems.push(`${where}: "blinds" should be normal, turbo or hyper, got ${describe(blinds)}.`);
    }
    rungs.push({ boss: boss as string, blinds: blinds as Speed });
  });
  return title ? { title, startingStack: stack as number, rungs } : null;
}
