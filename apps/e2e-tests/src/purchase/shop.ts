// Customers that buy while something is down: each one repeats what fails, as a person would, until the order is closed.
// For outages.ts (Docker Compose) and purchase-recovery (a cluster). Only for tests.
import { randomUUID } from 'node:crypto';
import { DISPATCH_AREA } from '../lib/config.js';
import { sleep } from '../lib/gateway-orders.js';
import { randomPoint } from '../lib/geo.js';
import { sendJson, type ApiResponse, type ProblemDetail } from '../lib/http.js';
import { newOrderRequest } from '../lib/order-client.js';
import { cardOf, CARDS } from '../lib/payment-client.js';
import { LA_ESPIGA } from '../lib/stores.js';

/** What each customer does with their order, in turns. */
type Ending = 'pays' | 'pays and cancels' | 'cancels' | 'pays and is rejected' | 'pays, and the answer is lost';
const ENDINGS: Ending[] = ['pays', 'pays and cancels', 'cancels', 'pays and is rejected', 'pays, and the answer is lost'];

export type PurchaseStep = 'create' | 'pay' | 'accept' | 'reject' | 'cancel';

/** One request, also the ones that are repeated. */
export interface Attempt {
  step: PurchaseStep;
  /** From performance.now(). */
  sentAt: number;
  ms: number;
  /** undefined: there was no answer, and error says why. */
  status?: number;
  error?: unknown;
}

export interface ShopOptions {
  gateway: string;
  tokens: { customer: string; merchant: string };
  /** Store of the merchant. */
  tenantId?: string;
  ordersPerSecond?: number;
  /** Nobody else comes in while there are this many customers inside: they repeat, and Kong has a limit of requests. */
  maxPending?: number;
  retryMs?: number;
  /** A customer repeats what failed for this long. */
  patienceMs?: number;
  /** A request without an answer is given up after this. */
  requestMs?: number;
  /** The store accepts the orders that are only paid. */
  accepts?: boolean;
  onAttempt?: (attempt: Attempt) => void;
}

export class Shop {
  readonly created: string[] = [];
  readonly failures: string[] = [];
  readonly answers = new Map<string, number>();
  private readonly pending = new Set<Promise<void>>();
  private readonly options: Required<Omit<ShopOptions, 'onAttempt'>> & Pick<ShopOptions, 'onAttempt'>;
  private next = 0;
  private isOpen = false;

  constructor(options: ShopOptions) {
    this.options = {
      tenantId: LA_ESPIGA.tenantId,
      ordersPerSecond: 4,
      maxPending: Number.POSITIVE_INFINITY,
      retryMs: 500,
      patienceMs: 120_000,
      requestMs: 60_000,
      accepts: false,
      ...options,
    };
  }

  /** Orders at a constant rate for that time, or until stop(). */
  async open(ms = Number.POSITIVE_INFINITY): Promise<void> {
    this.isOpen = true;
    for (const end = Date.now() + ms; this.isOpen && Date.now() < end; await sleep(1000 / this.options.ordersPerSecond)) {
      if (this.pending.size >= this.options.maxPending) continue;
      const ending = ENDINGS[this.next++ % ENDINGS.length] ?? 'pays';
      const visit = this.buy(ending)
        .catch((error: unknown) => void this.failures.push(`${ending}: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => this.pending.delete(visit));
      this.pending.add(visit);
    }
  }

  /** Nobody else comes in. */
  stop(): void {
    this.isOpen = false;
  }

  /** Waits for the customers that are inside. */
  async close(): Promise<void> {
    await Promise.all(this.pending);
  }

  private async buy(ending: Ending): Promise<void> {
    // The same key every time: however many requests it takes, it is one order
    const key = { 'Idempotency-Key': randomUUID() };
    const body = newOrderRequest(randomPoint(DISPATCH_AREA), { ...LA_ESPIGA, tenantId: this.options.tenantId });
    const { body: order } = await this.insist<{ orderId: string }>('create', '/orders', [201], body, key);
    const orderId = order?.orderId ?? '';
    this.created.push(orderId);
    if (ending !== 'cancels') {
      const card = cardOf(ending === 'pays, and the answer is lost' ? CARDS.noAnswer : CARDS.approved);
      // 404 until the event arrives. 200: an attempt without an answer did charge
      await this.insist('pay', '/payments', [200, 201, 202], { orderId, card });
    }
    const reason = { reason: 'Outage test' };
    if (ending === 'pays and cancels' || ending === 'cancels') await this.insist('cancel', `/orders/${orderId}/cancellation`, [204, 409], reason);
    // 409 while it is not PAID, and also when a request without an answer did reach the service
    if (ending === 'pays and is rejected') await this.insist('reject', `/orders/${orderId}/rejection`, [204], reason, {}, () => this.is(orderId, 'REJECTED'));
    if (ending === 'pays' && this.options.accepts) await this.insist('accept', `/orders/${orderId}/acceptance`, [204], undefined, {}, () => this.is(orderId, 'ACCEPTED'));
  }

  private async is(orderId: string, expected: string): Promise<boolean> {
    const headers = { Authorization: `Bearer ${this.options.tokens.customer}` };
    const order = await sendJson<{ status: string }>('GET', `${this.options.gateway}/api/v1/orders/${orderId}`, headers).catch(() => undefined);
    return order?.body?.status === expected;
  }

  /** Repeats a request until it has one of these answers. */
  private async insist<T>(step: PurchaseStep, path: string, expected: number[], body: unknown, headers = {}, isDone?: () => Promise<boolean>): Promise<ApiResponse<T>> {
    const { gateway, tokens, patienceMs, retryMs, requestMs, onAttempt } = this.options;
    const token = step === 'accept' || step === 'reject' ? tokens.merchant : tokens.customer;
    let last = '';
    for (const end = Date.now() + patienceMs; Date.now() < end; await sleep(retryMs)) {
      const sentAt = performance.now();
      let response: ApiResponse<T & ProblemDetail> | undefined;
      let error: unknown;
      try {
        response = await sendJson<T & ProblemDetail>('POST', `${gateway}/api/v1${path}`, { Authorization: `Bearer ${token}`, ...headers }, body, AbortSignal.timeout(requestMs));
      } catch (failure) {
        error = failure;
      }
      onAttempt?.({ step, sentAt, ms: performance.now() - sentAt, status: response?.status, error });
      last = `${path.split('/').at(-1)} ${response ? `${response.status} ${response.body?.code ?? ''}` : 'without an answer'}`.trim();
      this.answers.set(last, (this.answers.get(last) ?? 0) + 1);
      if (response && (expected.includes(response.status) || (response.status === 409 && (await isDone?.())))) return response;
    }
    throw new Error(`no answer to go on in ${patienceMs / 1000} s, the last one was: ${last}`);
  }
}
