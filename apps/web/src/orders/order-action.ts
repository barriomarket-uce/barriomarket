import { HttpError } from '../api/errors';
import { Observable } from '../state/observable';
import type { Order } from './order';
import { pause, READ_SIDE_DELAYS_MS, readUntil } from './read-until';

/** The read side needs a moment to show what the write side already decided: about 3 s in total. */
const CHECK_DELAYS_MS = [0, 300, 700, 1_000, 1_000];
/**
 * Code of the 503 of order-command-service when it could not stop the trip: the order did not change. Without it, nobody
 * knows, and the action may be stored later than the answer.
 */
const DISPATCH_UNAVAILABLE = 'DISPATCH_UNAVAILABLE';
/** For a 503 that does not say how long to wait */
const RETRY_MS = 2_000;
/** Title of the 409 of order-command-service when the courier already has the order */
const TRIP_STARTED = 'Trip already started';

export type ActionFailure =
  /** Somebody else moved the order, and the action is no longer possible */
  | 'changed'
  /** The order changed, and the action is still possible */
  | 'conflict'
  /** The courier already has the order: it cannot be cancelled */
  | 'trip-started'
  /** 503 that says that nothing changed: it can be repeated in a moment */
  | 'unavailable'
  /** Nobody confirmed the action, and the order has not changed */
  | 'unknown'
  | 'forbidden'
  | 'refused'
  /** Nobody knows, and the order could not be read either: it must be read before trying again */
  | 'unchecked';

export type ActionState =
  | { step: 'idle' }
  | { step: 'sending' }
  /** 204: the screen says so until the read side shows it */
  | { step: 'confirming' }
  /** waiting: it is too early to repeat it */
  | { step: 'failed'; reason: ActionFailure; waiting?: boolean };

export interface ActionRules {
  /** The order is in a status that allows the action */
  isPossible: (order: Order) => boolean;
  /** The order already is as the action leaves it */
  isDone: (order: Order) => boolean;
}

/** Something that a user does to one order. It never repeats the request by itself. */
export class OrderAction extends Observable<ActionState> {
  constructor(
    private readonly send: (reason: string) => Promise<void>,
    /** A new read of the order; undefined when it fails */
    private readonly readAgain: () => Promise<Order | undefined>,
    private readonly rules: ActionRules,
  ) {
    super({ step: 'idle' });
  }

  /** Forgets the last failure, but not what could not be checked. */
  open(): void {
    const state = this.getState();
    if (state.step === 'failed' && state.reason !== 'unchecked') this.change({ step: 'idle' });
  }

  async confirm(reason = ''): Promise<void> {
    const state = this.getState();
    if (state.step === 'sending' || state.step === 'confirming' || (state.step === 'failed' && state.waiting)) return;
    this.change({ step: 'sending' });
    if (state.step === 'failed' && state.reason === 'unchecked') return this.check('unknown');
    try {
      await this.send(reason);
    } catch (error) {
      return this.explain(error);
    }
    this.change({ step: 'confirming' });
    await readUntil(this.readAgain, this.rules.isDone, READ_SIDE_DELAYS_MS);
  }

  private async explain(error: unknown): Promise<void> {
    // Without an answer, or with a failure of the server, the action may be done
    if (!(error instanceof HttpError)) return this.check('unknown');
    if (error.status === 503 && error.code === DISPATCH_UNAVAILABLE) return this.wait(error.retryAfterMs || RETRY_MS);
    if (error.status >= 500) {
      // The change may still be on its way
      if (error.retryAfterMs) await pause(error.retryAfterMs);
      return this.check('unknown');
    }
    if (error.status === 409 && error.title === TRIP_STARTED) {
      this.change({ step: 'failed', reason: 'trip-started' });
      await readUntil(this.readAgain, (order) => !this.rules.isPossible(order), READ_SIDE_DELAYS_MS);
      return;
    }
    if (error.status === 409) return this.check('conflict');
    this.change({ step: 'failed', reason: error.status === 403 ? 'forbidden' : 'refused' });
  }

  private wait(ms: number): void {
    this.change({ step: 'failed', reason: 'unavailable', waiting: true });
    setTimeout(() => {
      const state = this.getState();
      if (state.step === 'failed' && state.waiting) this.change({ step: 'failed', reason: 'unavailable' });
    }, ms);
  }

  /** Reads the order to know what happened; ifPossible is the reason when the action still is. */
  private async check(ifPossible: 'conflict' | 'unknown'): Promise<void> {
    const order = await readUntil(this.readAgain, (read) => !this.rules.isPossible(read), CHECK_DELAYS_MS);
    if (!order) this.change({ step: 'failed', reason: 'unchecked' });
    else if (this.rules.isPossible(order)) this.change({ step: 'failed', reason: ifPossible });
    // The answer was lost, but not the action
    else if (ifPossible === 'unknown' && this.rules.isDone(order)) this.change({ step: 'idle' });
    else this.change({ step: 'failed', reason: 'changed' });
  }
}
