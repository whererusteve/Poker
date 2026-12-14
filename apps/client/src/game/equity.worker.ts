import { exactEquity } from '@poker/engine';

/** Works out all-in win chances off the main thread, so animations stay smooth. */
self.onmessage = (event: MessageEvent<{ id: number; hands: number[][]; board: number[] }>) => {
  const { id, hands, board } = event.data;
  const result = exactEquity(hands, board);
  self.postMessage({ id, equity: result.equity });
};
