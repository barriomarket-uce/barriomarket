import { HttpError, SessionEndedError } from '../api/errors';
import { Observable } from '../state/observable';
import type { Order } from './order';
import { statusView } from './order-status';

const EVERY_MS = 5_000;
/** Right after it is created, an order can be missing from the read side: about 10 s in total. */
const NOT_FOUND_DELAYS_MS = [250, 500, 1_000, 2_000, 3_000, 3_000];
const FAILURE_DELAYS_MS = [10_000, 20_000, 30_000];

export type WatchState =
  | { status: 'loading' }
  | { status: 'not-found' }
  /** No answer yet; it keeps trying */
  | { status: 'unavailable' }
  /** stale: the last reads failed. changed: the status is not the first one shown */
  | { status: 'ready'; order: Order; stale: boolean; changed: boolean };

export interface PageVisibility {
  isHidden(): boolean;
  /** Calls the listener when it changes; returns how to stop */
  subscribe(listener: () => void): () => void;
}

export const documentVisibility: PageVisibility = {
  isHidden: () => document.hidden,
  subscribe: (listener) => {
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
  },
};

/** Reads an order again and again while it can change, one read at a time. */
export class OrderWatcher extends Observable<WatchState> {
  private running = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reading: Promise<Order | undefined> | undefined;
  private abort = new AbortController();
  private notFound = 0;
  private failures = 0;
  private stopListening: () => void = () => undefined;

  constructor(
    private readonly read: (signal: AbortSignal) => Promise<Order>,
    private readonly visibility: PageVisibility = documentVisibility,
  ) {
    super({ status: 'loading' });
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.abort = new AbortController();
    this.stopListening = this.visibility.subscribe(() => {
      clearTimeout(this.timer);
      if (!this.visibility.isHidden() && !this.isOver()) void this.next();
    });
    if (!this.visibility.isHidden() && !this.isOver()) void this.next();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
    this.abort.abort();
    this.reading = undefined;
    this.stopListening();
  }

  /** A read that starts after this call. Undefined when it fails; the state tells the rest. */
  async refresh(): Promise<Order | undefined> {
    await this.reading;
    return this.next();
  }

  private next(): Promise<Order | undefined> {
    if (!this.running) return Promise.resolve(undefined);
    if (this.reading) return this.reading;
    clearTimeout(this.timer);
    const { signal } = this.abort;
    const reading = this.read(signal)
      .then(
        (order) => (signal.aborted ? undefined : this.accept(order)),
        (error: unknown) => (signal.aborted ? undefined : this.fail(error)),
      )
      .then((order) => {
        if (signal.aborted) return undefined;
        this.reading = undefined;
        return order;
      });
    this.reading = reading;
    return reading;
  }

  private accept(order: Order): Order {
    const state = this.getState();
    const shown = state.status === 'ready' ? state : undefined;
    this.failures = 0;
    // Only an older version is out of date. ASSIGNED keeps the version of READY_FOR_PICKUP, and updatedAt is
    // the clock of whichever replica projected the event, so it cannot order two answers
    const newest = shown && order.version < shown.order.version ? shown.order : order;
    this.change({
      status: 'ready',
      order: newest,
      stale: false,
      changed: shown !== undefined && (shown.changed || newest.status !== shown.order.status),
    });
    this.schedule(EVERY_MS);
    return newest;
  }

  private fail(error: unknown): undefined {
    if (error instanceof SessionEndedError) return;
    const state = this.getState();
    if (state.status !== 'ready' && error instanceof HttpError && error.status === 404) {
      const delay = NOT_FOUND_DELAYS_MS[this.notFound++];
      if (delay === undefined) this.change({ status: 'not-found' });
      else this.schedule(delay);
      return;
    }
    this.change(state.status === 'ready' ? { ...state, stale: true } : { status: 'unavailable' });
    this.schedule(FAILURE_DELAYS_MS[Math.min(this.failures++, FAILURE_DELAYS_MS.length - 1)] ?? EVERY_MS);
  }

  private isOver(): boolean {
    const state = this.getState();
    return state.status === 'not-found' || (state.status === 'ready' && statusView(state.order.status).phase === 'final');
  }

  private schedule(delay: number): void {
    clearTimeout(this.timer);
    if (!this.running || this.isOver() || this.visibility.isHidden()) return;
    this.timer = setTimeout(() => void this.next(), delay);
  }
}
