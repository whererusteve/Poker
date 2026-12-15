import { readFileSync } from 'node:fs';
import {
  FAIRNESS_SCHEME,
  HmacStream,
  commitTo,
  deckFromSeeds,
  randomInt,
  shuffledDeck,
  type Dealer,
  type FairnessRecord,
  type RandomSource,
} from '@poker/engine';
import { loadContent } from '../src/content';
import type { Scheduler } from '../src/runner';

/** The real content files from the repo, as the server reads them. */
const contentDir = new URL('../../../content/', import.meta.url);
export const CONTENT = loadContent(
  readFileSync(new URL('bots.yaml', contentDir), 'utf8'),
  readFileSync(new URL('ladder.yaml', contentDir), 'utf8'),
);

/** A clock that only moves when the test says so. */
export class ManualScheduler implements Scheduler {
  private t = 0;
  private seq = 0;
  private tasks: { at: number; seq: number; fn: () => void }[] = [];
  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const task = { at: this.t + Math.max(0, ms), seq: ++this.seq, fn };
    this.tasks.push(task);
    return task;
  };
  clearTimeout = (h: unknown) => {
    this.tasks = this.tasks.filter((t) => t !== h);
  };
  get pending(): number {
    return this.tasks.length;
  }
  /** Run the next timer, moving the clock forward to it. False if nothing is waiting. */
  runNext(): boolean {
    if (this.tasks.length === 0) return false;
    this.tasks.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const task = this.tasks.shift()!;
    this.t = task.at;
    task.fn();
    return true;
  }
}

export function seeded(label: string): RandomSource {
  return new HmacStream(new Uint8Array(32).fill(7), new TextEncoder().encode(label));
}

export function seededDealer(label: string): Dealer {
  const rng = seeded(`deals-${label}`);
  return { deal: () => ({ deck: shuffledDeck(rng), fairness: null }) };
}

/** A provably fair dealer whose seeds come from a fixed stream: checkable like the real one, and the same every run. */
export function seededFairDealer(label: string): Dealer {
  const rng = seeded(`fair-${label}`);
  const hex = (bytes: number) => Array.from({ length: bytes }, () => randomInt(rng, 256).toString(16).padStart(2, '0')).join('');
  return {
    deal(handId) {
      const serverSeed = hex(32);
      const fairness: FairnessRecord = { scheme: FAIRNESS_SCHEME, serverSeed, clientSeeds: [hex(16)], handId, commitment: commitTo(serverSeed) };
      return { deck: deckFromSeeds(fairness), fairness };
    },
  };
}
