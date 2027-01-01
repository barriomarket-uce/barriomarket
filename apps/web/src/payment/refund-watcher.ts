import { HttpError, SessionEndedError } from '../api/errors';
import { Observable } from '../state/observable';
import { type PageVisibility, Poller } from '../state/poller';
import type { Payment } from './payment-api';

/** What happened with the money of an order that was cancelled or rejected. */
export type RefundState =
  | 'loading'
  /** It keeps trying */
  | 'failed'
  /** There is an attempt without result: if it charges, it is given back */
  | 'unknown'
  | 'returning'
  | 'returned'
  | 'not-charged'
  /** The service knows nothing about this order, which is from before it */
  | 'no-record';

const STATES: Record<string, RefundState> = {
  PAYMENT_APPROVED: 'returning',
  REFUND_IN_PROGRESS: 'returning',
  PAYMENT_REFUNDED: 'returned',
  CARD_DECLINED: 'not-charged',
  INSUFFICIENT_FUNDS: 'not-charged',
  PAYMENT_NOT_COMPLETED: 'not-charged',
};

const ENDS: readonly RefundState[] = ['returned', 'not-charged', 'no-record'];

/** Reads the payment of a closed order until nothing else can happen with it. */
export class RefundWatcher extends Observable<RefundState> {
  private readonly poller: Poller<{ payment: Payment | undefined }>;

  constructor(
    read: (signal: AbortSignal) => Promise<Payment | undefined>,
    /** The order says that it was paid */
    private readonly wasPaid: boolean,
    visibility?: PageVisibility,
  ) {
    super('loading');
    this.poller = new Poller(
      {
        read: async (signal) => ({ payment: await read(signal) }),
        accept: (answer) => {
          this.change(this.stateOf(answer.payment));
          return answer;
        },
        fail: (error) => this.fail(error),
        everyMs: 2_000,
        isOver: () => ENDS.includes(this.getState()),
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

  retry(): void {
    this.change('loading');
    void this.poller.refresh();
  }

  private stateOf(payment: Payment | undefined): RefundState {
    if (!payment) return this.wasPaid ? 'no-record' : 'not-charged';
    return Object.hasOwn(STATES, payment.code) ? (STATES[payment.code] ?? 'unknown') : 'unknown';
  }

  private fail(error: unknown): 'back-off' | 'stop' {
    if (error instanceof SessionEndedError) return 'stop';
    if (error instanceof HttpError && error.code === 'ORDER_NOT_FOUND') {
      this.change('no-record');
      return 'stop';
    }
    this.change('failed');
    return 'back-off';
  }
}
