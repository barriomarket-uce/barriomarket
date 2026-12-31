import type { GeoPoint } from './geo.js';
import { sendJson, type ApiResponse } from './http.js';
import { identityHeaders, type Identity } from './order-client.js';

/** Order as order-query-service returns it (the fields the tests read). */
export interface OrderView {
  orderId: string;
  tenantId: string;
  customerId: string;
  status: string;
  orderVersion: number;
  lines: { productId: string; name: string; unitPrice: string; quantity: number }[];
  deliveryFee: string;
  discount: string;
  total: string;
  pickup: GeoPoint;
  dropoff: GeoPoint;
  courierId: string | null;
  tripId: string | null;
  rejectionReason: string | null;
  rejectedAt: string | null;
  cancellationReason: string | null;
  createdAt: string | null;
  paidAt: string | null;
  acceptedAt: string | null;
  readyAt: string | null;
  assignedAt: string | null;
  inTransitAt: string | null;
  deliveredAt: string | null;
}

export interface OrderPage {
  items: OrderView[];
  nextCursor: string | null;
}

/**
 * Repeats an async call until done(result) holds or timeoutMs passes, waiting intervalMs between
 * calls. Returns the last result (the caller asserts on it), so a timeout fails with real data.
 */
export async function pollUntil<T>(
  call: () => Promise<T>,
  done: (result: T) => boolean,
  { timeoutMs, intervalMs = 100 }: { timeoutMs: number; intervalMs?: number },
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let result = await call();
  while (!done(result) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    result = await call();
  }
  return result;
}

/**
 * Minimal REST client of order-query-service (native fetch), with the identity headers Kong would
 * set. The read model is eventually consistent: use waitFor right after a command.
 */
export class OrderQueryClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tenantId: string,
  ) {}

  async get(orderId: string, as: Identity): Promise<ApiResponse<OrderView>> {
    return sendJson<OrderView>('GET', `${this.baseUrl}/api/v1/orders/${encodeURIComponent(orderId)}`, this.headers(as));
  }

  async list(as: Identity, query: Record<string, string> = {}): Promise<ApiResponse<OrderPage>> {
    const search = new URLSearchParams(query).toString();
    return sendJson<OrderPage>('GET', `${this.baseUrl}/api/v1/orders${search ? `?${search}` : ''}`, this.headers(as));
  }

  /** GET until the order is visible and done(order) holds, or the timeout passes. */
  async waitFor(
    orderId: string,
    as: Identity,
    done: (order: OrderView) => boolean,
    timeoutMs: number,
  ): Promise<ApiResponse<OrderView>> {
    return pollUntil(
      () => this.get(orderId, as),
      (response) => response.status === 200 && response.body !== undefined && done(response.body),
      { timeoutMs },
    );
  }

  private headers(as: Identity): Record<string, string> {
    return identityHeaders(as, this.tenantId);
  }
}
