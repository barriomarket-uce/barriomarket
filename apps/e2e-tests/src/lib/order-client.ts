import { randomUUID } from 'node:crypto';
import type { GeoPoint } from './geo.js';

/** Order transitions without a body (POST /api/v1/orders/{id}/<step>); cancellation has its own method. */
export type OrderStep = 'payment-confirmation' | 'acceptance' | 'ready';

export interface ApiResponse<T = unknown> {
  status: number;
  contentType: string;
  body: T | undefined;
}

/** RFC 9457 problem details returned by order-command-service. */
export interface ProblemDetail {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;
}

export interface CreatedOrder {
  orderId: string;
  status: string;
}

/** Body of POST /api/v1/orders with one line, picked up at the given point. */
export function newOrderRequest(pickup: GeoPoint, dropOff: GeoPoint): Record<string, unknown> {
  return {
    lines: [{ productId: 'SKU-E2E-1', name: 'Seco de pollo', unitPrice: 4.5, quantity: 2 }],
    deliveryFee: 1.5,
    discount: 0,
    pickup,
    deliveryAddress: { street: 'Av. Amazonas N24-03', reference: 'E2E', lat: dropOff.lat, lon: dropOff.lon },
  };
}

/** Minimal REST client of order-command-service (native fetch). */
export class OrderClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tenantId: string,
    private readonly customerId = 'e2e-customer',
  ) {}

  async create(body: Record<string, unknown>): Promise<ApiResponse<CreatedOrder>> {
    return this.post<CreatedOrder>('/api/v1/orders', body);
  }

  async step(orderId: string, step: OrderStep): Promise<ApiResponse<ProblemDetail>> {
    return this.post<ProblemDetail>(`/api/v1/orders/${encodeURIComponent(orderId)}/${step}`);
  }

  async cancel(orderId: string, reason: string): Promise<ApiResponse<ProblemDetail>> {
    return this.post<ProblemDetail>(`/api/v1/orders/${encodeURIComponent(orderId)}/cancellation`, { reason });
  }

  private async post<T>(path: string, body?: unknown): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {
      'X-Tenant-Id': this.tenantId,
      'X-Customer-Id': this.customerId,
      'X-Correlation-Id': randomUUID(),
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const contentType = response.headers.get('content-type') ?? '';
    const text = await response.text();
    const parsed = text !== '' && contentType.includes('json') ? (JSON.parse(text) as T) : undefined;
    return { status: response.status, contentType, body: parsed };
  }
}
