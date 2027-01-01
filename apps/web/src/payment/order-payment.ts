import { HttpError, SessionEndedError } from '../api/errors';
import { Observable } from '../state/observable';
import { monotonicNow } from '../state/monotonic';
import { type PageVisibility, Poller } from '../state/poller';
import type { Payment, PaymentApi } from './payment-api';
import type { Card } from './test-cards';

const POLL_MS = 2_000;
/** Right after it is created, an order can be missing from payment-service: about 15 s in total. */
const NOT_FOUND_DELAYS_MS = [500, 1_000, 2_000, 3_000, 4_000, 4_500];
/** A request whose answer was lost is in the service well before this. Later, there is no charge to find. */
const LOST_MS = 10_000;
/** For a 503 that does not say how long to wait */
const RETRY_MS = 2_000;

/** Why the form is shown again. None of them charged anything. */
export type PaymentNotice =
  | 'declined'
  | 'no-funds'
  | 'not-completed'
  | 'test-only'
  /** The only thing that the form cannot check is whether the card expired */
  | 'expired-card'
  /** The service did not attend the request, or it did not leave: what was written is still good */
  | 'unavailable'
  | 'not-sent'
  | 'session'
  | 'forbidden'
  | 'refused'
  /** There was no answer, and there is no charge */
  | 'no-charge';

export type ClosedReason = 'cancelled' | 'rejected' | 'nothing-to-pay';

export type PaymentState =
  /** Nothing is offered until it is known whether there is a payment already */
  | { step: 'checking'; failing: boolean }
  /** waiting: it is too early to try again */
  | { step: 'form'; notice?: PaymentNotice; waiting?: boolean }
  | { step: 'sending' }
  /** The service has it, and has no result yet */
  | { step: 'processing' }
  /** There was no answer. offline: not to the question of what happened either */
  | { step: 'uncertain'; offline: boolean }
  | { step: 'charged' }
  /** It was charged, and it is being given back because the order was closed */
  | { step: 'returned' }
  | { step: 'closed'; reason: ClosedReason }
  | { step: 'not-found' };

const ASKING: readonly PaymentState['step'][] = ['checking', 'processing', 'uncertain'];

/** The card that was written still is good to try again. */
export const keepsCard = (state: PaymentState): boolean =>
  state.step === 'form' && (state.notice === 'unavailable' || state.notice === 'not-sent');

/**
 * The payment of one order. Each call to pay sends one request at most, and while nobody knows what happened with it
 * there is no form: it asks until it knows. payment-service is what makes a second charge impossible; this only
 * avoids confusing the user.
 */
export class OrderPayment extends Observable<PaymentState> {
  private readonly poller: Poller<{ payment: Payment | undefined }>;
  private notFound = 0;
  /** The attempt that was there before the last request */
  private before: string | undefined;
  /** First time that the service answered after the lost answer */
  private answeredAt: number | undefined;

  constructor(
    private readonly orderId: string,
    private readonly api: Pick<PaymentApi, 'pay' | 'read'>,
    visibility?: PageVisibility,
    private readonly now: () => number = monotonicNow,
  ) {
    super({ step: 'checking', failing: false });
    this.poller = new Poller(
      {
        read: async (signal) => ({ payment: await api.read(orderId, signal) }),
        accept: (read) => {
          this.take(read.payment);
          return read;
        },
        fail: (error) => this.failRead(error),
        everyMs: POLL_MS,
        isOver: () => !ASKING.includes(this.getState().step),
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

  /** The page was kept by the browser and is shown again: another one may have paid. */
  reopen(): void {
    const { step } = this.getState();
    if (step !== 'form') return;
    this.change({ step: 'checking', failing: false });
    void this.poller.refresh();
  }

  /** It does nothing unless the form is open, so a double click is one payment. */
  async pay(card: Card): Promise<void> {
    const state = this.getState();
    if (state.step !== 'form' || state.waiting) return;
    this.change({ step: 'sending' });
    let known: Payment | undefined;
    try {
      known = await this.api.read(this.orderId);
    } catch (error) {
      return this.change(error instanceof SessionEndedError ? { step: 'form' } : { step: 'form', notice: 'not-sent' });
    }
    // Another tab has paid, or is paying
    if (known && !isFailed(known.code)) return this.follow(known.code);
    this.before = known?.id;
    try {
      const { code } = await this.api.pay(this.orderId, card);
      this.follow(code);
    } catch (error) {
      this.explain(error);
    }
  }

  private explain(error: unknown): void {
    if (error instanceof SessionEndedError) return this.change({ step: 'form' });
    if (!(error instanceof HttpError)) return this.ask();
    const { status, code, problem, retryAfterMs } = error;
    if (code === 'ORDER_NOT_PAYABLE') return this.refuse(problem?.reason);
    if (code === 'ORDER_NOT_FOUND') return this.change({ step: 'not-found' });
    if (code !== undefined && isFailed(code)) return this.change({ step: 'form', notice: FAILED[code] });
    if (code === 'PAYMENT_UNAVAILABLE' || status === 429) return this.wait(retryAfterMs || RETRY_MS);
    // The gateway, or a service that broke: the charge may be done
    if (status >= 500) return this.ask();
    this.change({ step: 'form', notice: REFUSED[status] ?? 'refused' });
  }

  private refuse(reason: unknown): void {
    if (reason === 'ALREADY_PAID') this.change({ step: 'charged' });
    else if (reason === 'REJECTED') this.change({ step: 'closed', reason: 'rejected' });
    else if (reason === 'NOTHING_TO_PAY') this.change({ step: 'closed', reason: 'nothing-to-pay' });
    else this.change({ step: 'closed', reason: 'cancelled' });
  }

  private wait(ms: number): void {
    this.change({ step: 'form', notice: 'unavailable', waiting: true });
    setTimeout(() => {
      const state = this.getState();
      if (state.step === 'form' && state.waiting) this.change({ step: 'form', notice: 'unavailable' });
    }, ms);
  }

  /** There is no answer: what happened is in the service. */
  private ask(): void {
    this.answeredAt = undefined;
    this.change({ step: 'uncertain', offline: false });
    void this.poller.refresh();
  }

  private follow(code: string): void {
    this.show(code);
    if (this.getState().step === 'processing') void this.poller.refresh();
  }

  private show(code: string): void {
    const notice = Object.hasOwn(FAILED, code) ? FAILED[code] : undefined;
    if (notice) this.change({ step: 'form', notice });
    else if (code === 'PAYMENT_APPROVED') this.change({ step: 'charged' });
    else if (code === 'REFUND_IN_PROGRESS' || code === 'PAYMENT_REFUNDED') this.change({ step: 'returned' });
    // Also a code of a newer service: it is not a reason to pay again
    else this.change({ step: 'processing' });
  }

  private take(payment: Payment | undefined): void {
    if (this.getState().step === 'uncertain' && (!payment || payment.id === this.before)) {
      this.answeredAt ??= this.now();
      if (this.now() - this.answeredAt >= LOST_MS) this.change({ step: 'form', notice: 'no-charge' });
      else this.change({ step: 'uncertain', offline: false });
    } else if (payment) this.show(payment.code);
    // A payment that the service has accepted does not go away
    else if (this.getState().step !== 'processing') this.change({ step: 'form' });
  }

  private failRead(error: unknown): 'stop' | number {
    if (error instanceof SessionEndedError) return 'stop';
    const state = this.getState();
    if (state.step === 'checking' && error instanceof HttpError && error.code === 'ORDER_NOT_FOUND') {
      const delay = NOT_FOUND_DELAYS_MS[this.notFound++];
      if (delay === undefined) this.change({ step: 'not-found' });
      return delay ?? 'stop';
    }
    if (state.step === 'checking') this.change({ step: 'checking', failing: true });
    if (state.step === 'uncertain') this.change({ step: 'uncertain', offline: true });
    return POLL_MS;
  }
}

/** Codes of an attempt that is over and charged nothing, in a read and in the answer to a payment. */
const FAILED: Record<string, PaymentNotice> = {
  CARD_DECLINED: 'declined',
  INSUFFICIENT_FUNDS: 'no-funds',
  PAYMENT_NOT_COMPLETED: 'not-completed',
  TEST_CARDS_ONLY: 'test-only',
  INVALID_REQUEST: 'expired-card',
};
const isFailed = (code: string) => Object.hasOwn(FAILED, code);

const REFUSED: Record<number, PaymentNotice> = { 401: 'session', 403: 'forbidden' };
