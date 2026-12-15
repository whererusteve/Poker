import type { Action, Dealer, RandomSource } from '@poker/engine';
import type { DisplayState } from './display';
import type { MatchController } from './messages';
import { MatchRunner, type MatchSetup, type Scheduler } from './runner';
import { Viewer, type EquityFn } from './viewer';

/**
 * The solo game: the dealer (MatchRunner) and your screen (Viewer), wired
 * straight together. Online, the same two pieces talk over the network
 * instead, with the runner on the server.
 *
 * It has no React in it, so the tests can drive a whole match at full speed
 * with a fake clock.
 */

export interface ControllerOptions {
  scheduler?: Scheduler;
  /** Randomness for bot decisions and taunts (never for the deck). */
  rng?: RandomSource;
  dealer?: Dealer;
  equity?: EquityFn;
  /** Multiplier for every pause, read live from settings. 0 = no pauses. */
  pace?: () => number;
  /** Shot clock in seconds, read live from settings. 0 = off. */
  shotClock?: () => number;
  /** For tests: see RunnerOptions. */
  tableId?: string;
  firstButton?: number;
}

export class GameController implements MatchController {
  readonly setup: MatchSetup;
  private readonly runner: MatchRunner;
  private readonly viewer: Viewer;
  private readonly me: number;

  constructor(setup: MatchSetup, options: ControllerOptions = {}) {
    this.setup = setup;
    this.me = setup.contestants.findIndex((c) => c.profile === null);
    this.viewer = new Viewer(setup.contestants, setup.startingStack, this.me, {
      scheduler: options.scheduler,
      equity: options.equity ?? null,
      pace: options.pace,
    });
    this.runner = new MatchRunner(setup, { ...options, reveal: 'each-hand' }, (to, msg) => {
      if (to === 'all' || to === this.me) this.viewer.receive(msg);
    });
  }

  subscribe = (fn: () => void): (() => void) => this.viewer.subscribe(fn);

  getState = (): DisplayState => this.viewer.getState();

  start(): void {
    this.runner.start();
  }

  act(action: Action): string | null {
    if (this.me < 0) return 'It is not your turn.';
    return this.runner.act(this.me, action);
  }

  dispose(): void {
    this.runner.dispose();
    this.viewer.dispose();
  }
}
