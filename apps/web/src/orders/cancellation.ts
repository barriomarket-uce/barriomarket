import { HttpError } from '../api/errors';
import { Observable } from '../state/observable';
import type { Order } from './order';
import { isCancellableByCustomer, statusView } from './order-status';

export const CANCELLATION_REASONS = ['Me equivoqué', 'Tarda mucho', 'Ya no lo necesito'] as const;
/** The API requires a reason, and choosing one is optional for the user. */
export const DEFAULT_REASON = 'Cancelado por el cliente';

/** The read side needs a moment to show what the write side already decided: about 3 s in total. */
const CHECK_DELAYS_MS = [0, 300, 700, 1_000, 1_000];
/** After a 204; later, the normal reads of the screen take over. */
const CONFIRM_DELAYS_MS = [0, 300, 700, 1_000, 2_000];

export type CancellationFailure =
  /** The store accepted the order: it can no longer be cancelled */
  | 'accepted'
  /** It can still be cancelled */
  | 'conflict'
  | 'unknown'
  | 'refused'
  /** Nobody knows, and the order could not be read either: it must be read before trying again */
  | 'unchecked';

export type CancellationState =
  | { step: 'idle' }
  | { step: 'sending' }
  /** 204: the screen says so until the read side shows CANCELLED */
  | { step: 'confirming' }
  | { step: 'failed'; reason: CancellationFailure };

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Cancellation of one order by its customer. It never repeats the request by itself. */
export class Cancellation extends Observable<CancellationState> {
  constructor(
    private readonly send: (reason: string) => Promise<void>,
    /** A new read of the order; undefined when it fails */
    private readonly readAgain: () => Promise<Order | undefined>,
  ) {
    super({ step: 'idle' });
  }

  /** The dialog opens. What could not be checked is not forgotten. */
  open(): void {
    const state = this.getState();
    if (state.step === 'failed' && state.reason !== 'unchecked') this.change({ step: 'idle' });
  }

  async confirm(reason: string = DEFAULT_REASON): Promise<void> {
    const state = this.getState();
    if (state.step === 'sending' || state.step === 'confirming') return;
    this.change({ step: 'sending' });
    if (state.step === 'failed' && state.reason === 'unchecked') return this.check('unknown');
    try {
      await this.send(reason);
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) return this.check('conflict');
      if (error instanceof HttpError && error.status < 500) return this.change({ step: 'failed', reason: 'refused' });
      return this.check('unknown');
    }
    this.change({ step: 'confirming' });
    await this.readUntil((order) => statusView(order.status).phase === 'final', CONFIRM_DELAYS_MS);
  }

  /** Reads the order to know what happened; ifCancellable is the reason when it can still be cancelled. */
  private async check(ifCancellable: 'conflict' | 'unknown'): Promise<void> {
    const order = await this.readUntil(({ status }) => !isCancellableByCustomer(status), CHECK_DELAYS_MS);
    if (!order) this.change({ step: 'failed', reason: 'unchecked' });
    else if (isCancellableByCustomer(order.status)) this.change({ step: 'failed', reason: ifCancellable });
    // Cancelled or rejected: the screen of the order already says it
    else if (order.status === 'CANCELLED' || order.status === 'REJECTED') this.change({ step: 'idle' });
    else this.change({ step: 'failed', reason: 'accepted' });
  }

  private async readUntil(done: (order: Order) => boolean, delays: readonly number[]): Promise<Order | undefined> {
    let last: Order | undefined;
    for (const delay of delays) {
      if (delay > 0) await pause(delay);
      last = (await this.readAgain()) ?? last;
      if (last && done(last)) break;
    }
    return last;
  }
}
