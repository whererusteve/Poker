import { exactEquity, type Card } from '@poker/engine';
import type { EquityFn } from './controller';

let worker: Worker | null | undefined;
let nextId = 0;
const waiting = new Map<number, (equity: number[]) => void>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./equity.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; equity: number[] }>) => {
      waiting.get(e.data.id)?.(e.data.equity);
      waiting.delete(e.data.id);
    };
    worker.onerror = () => {
      worker = null;
    };
  } catch {
    worker = null;
  }
  return worker;
}

/** Exact win chances, worked out in the background where the browser allows it. */
export const browserEquity: EquityFn = (hands: Card[][], board: Card[]) => {
  const w = getWorker();
  if (!w) return Promise.resolve(exactEquity(hands, board).equity);
  const id = ++nextId;
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      waiting.delete(id);
      resolve(exactEquity(hands, board).equity);
    }, 4000);
    waiting.set(id, (eq) => {
      clearTimeout(timeout);
      resolve(eq);
    });
    w.postMessage({ id, hands, board });
  });
};
