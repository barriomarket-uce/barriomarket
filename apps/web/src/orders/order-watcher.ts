import { HttpError, SessionEndedError } from '../api/errors';
import { Observable } from '../state/observable';
import { type PageVisibility, Poller } from '../state/poller';
import type { Order } from './order';
import { statusView } from './order-status';

/** Right after it is created, an order can be missing from the read side: about 10 s in total. */
const NOT_FOUND_DELAYS_MS = [250, 500, 1_000, 2_000, 3_000, 3_000];

export type WatchState =
  | { status: 'loading' }
  | { status: 'not-found' }
  /** No answer yet; it keeps trying */
  | { status: 'unavailable' }
  /** stale: the last reads failed. changed: the status is not the first one shown */
  | { status: 'ready'; order: Order; stale: boolean; changed: boolean };

/** The limit never changes, and each answer gives it late: by its trip, and by the seconds being whole. The earliest is the best. */
function withPayBy(order: Order, known: number | undefined): Order {
  return order.payBy !== undefined && known !== undefined && known < order.payBy ? { ...order, payBy: known } : order;
}

/** Reads an order again and again while it can change and the page is visible. */
export class OrderWatcher extends Observable<WatchState> {
  private readonly poller: Poller<Order>;
  private notFound = 0;

  constructor(read: (signal: AbortSignal) => Promise<Order>, visibility?: PageVisibility) {
    super({ status: 'loading' });
    this.poller = new Poller(
      {
        read,
        accept: (order) => this.apply(order),
        fail: (error) => this.fail(error),
        everyMs: 5_000,
        isOver: () => this.isOver(),
      },
      visibility,
    );
  }

  start(): void {
    this.poller.start();
  }

  stop(): void {
    this.poller.stop();
  }

  /** A read that starts after this call. Undefined when it fails; the state tells the rest. */
  refresh(): Promise<Order | undefined> {
    return this.poller.refresh();
  }

  /** Takes an order that was read here or somewhere else, and gives the newest one. */
  apply(order: Order): Order {
    const state = this.getState();
    const shown = state.status === 'ready' ? state : undefined;
    // Only an older version is out of date. ASSIGNED keeps the version of READY_FOR_PICKUP, and updatedAt is
    // the clock of whichever replica projected the event, so it cannot order two answers
    const newest = shown && order.version < shown.order.version ? shown.order : withPayBy(order, shown?.order.payBy);
    this.change({
      status: 'ready',
      order: newest,
      stale: false,
      changed: shown !== undefined && (shown.changed || newest.status !== shown.order.status),
    });
    return newest;
  }

  private fail(error: unknown): 'back-off' | 'stop' | number {
    if (error instanceof SessionEndedError) return 'stop';
    const state = this.getState();
    if (state.status !== 'ready' && error instanceof HttpError && error.status === 404) {
      const delay = NOT_FOUND_DELAYS_MS[this.notFound++];
      if (delay === undefined) this.change({ status: 'not-found' });
      return delay ?? 'stop';
    }
    this.change(state.status === 'ready' ? { ...state, stale: true } : { status: 'unavailable' });
    return 'back-off';
  }

  private isOver(): boolean {
    const state = this.getState();
    return state.status === 'not-found' || (state.status === 'ready' && statusView(state.order.status).phase === 'final');
  }
}
