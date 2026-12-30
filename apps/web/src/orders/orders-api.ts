import type { ApiClient } from '../api/api-client';
import type { GeoPoint } from '../map/geo';
import { InvalidOrderError, type Order, parseOrder, parseOrderId } from './order';

const WRITE_TIMEOUT_MS = 15_000;
const READ_TIMEOUT_MS = 10_000;

export interface NewOrder {
  /** The store that receives it */
  tenantId: string;
  lines: { productId: string; quantity: number }[];
  street: string;
  /** Empty when the user wrote none */
  reference: string;
  dropoff: GeoPoint;
}

export interface OrderPage {
  orders: Order[];
  /** Opaque; missing on the last page */
  nextCursor?: string;
}

export interface OrderFilter {
  /** Only one: the API takes no list */
  status?: string;
  /** Created at this moment or later */
  from?: Date;
  /** Orders per page, 100 at most */
  limit?: number;
  cursor?: string;
}

/** The orders of the user: writes in order-command-service, reads in order-query-service, both behind Kong. */
export class OrdersApi {
  constructor(private readonly api: Pick<ApiClient, 'request'>) {}

  /**
   * key: the same one repeats the request, and never creates a second order.
   * Gives the id of the order, or undefined if it was created but the answer cannot be read.
   */
  async create(order: NewOrder, key: string): Promise<string | undefined> {
    const response = await this.post(
      '/api/v1/orders',
      {
        tenantId: order.tenantId,
        lines: order.lines.map(({ productId, quantity }) => ({ productId, quantity })),
        deliveryAddress: { street: order.street, ...(order.reference && { reference: order.reference }), ...order.dropoff },
      },
      { 'Idempotency-Key': key },
    );
    const body = (await response.json().catch(() => undefined)) as { orderId?: unknown } | undefined;
    return parseOrderId(typeof body?.orderId === 'string' ? body.orderId : null);
  }

  async cancel(orderId: string, reason: string): Promise<void> {
    await this.post(`/api/v1/orders/${orderId}/cancellation`, { reason });
  }

  /** The payment of the demonstration: payment-service does not exist. */
  async confirmPayment(orderId: string): Promise<void> {
    await this.post(`/api/v1/orders/${orderId}/payment-confirmation`);
  }

  async accept(orderId: string): Promise<void> {
    await this.post(`/api/v1/orders/${orderId}/acceptance`);
  }

  async reject(orderId: string, reason: string): Promise<void> {
    await this.post(`/api/v1/orders/${orderId}/rejection`, { reason });
  }

  async markReady(orderId: string): Promise<void> {
    await this.post(`/api/v1/orders/${orderId}/ready`);
  }

  async get(orderId: string, signal: AbortSignal): Promise<Order> {
    return parseOrder(await this.read(`/api/v1/orders/${orderId}`, signal));
  }

  /** Newest first. */
  async list({ status, from, limit, cursor }: OrderFilter = {}, signal?: AbortSignal): Promise<OrderPage> {
    const query = new URLSearchParams({
      ...(status && { status }),
      ...(from && { from: from.toISOString() }),
      ...(limit && { limit: String(limit) }),
      ...(cursor && { cursor }),
    });
    const body = (await this.read(`/api/v1/orders${query.size > 0 ? `?${query}` : ''}`, signal)) as { items?: unknown; nextCursor?: unknown } | undefined;
    if (!Array.isArray(body?.items)) throw new InvalidOrderError('Not a page of orders');
    return {
      orders: body.items.map(parseOrder),
      nextCursor: typeof body.nextCursor === 'string' && body.nextCursor !== '' ? body.nextCursor : undefined,
    };
  }

  private post(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return this.api.request(path, {
      method: 'POST',
      ...(body !== undefined && { headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    });
  }

  private async read(path: string, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
    const response = await this.api.request(path, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    return response.json();
  }
}
