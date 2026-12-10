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

/** Cognito groups of the platform (ADR-014), sent in X-User-Groups. */
export type Group = 'GLOBAL_ADMIN' | 'TENANT_OWNER' | 'TENANT_STAFF' | 'CUSTOMER' | 'COURIER';

/**
 * Caller identity. Behind Kong it comes from the access token claims (sub and cognito:groups); in
 * Docker Compose there is no Kong, so the client sends the headers directly.
 */
export interface Identity {
  userId: string;
  groups: Group[];
}

export const customer = (userId = 'e2e-customer'): Identity => ({ userId, groups: ['CUSTOMER'] });
export const owner = (userId = 'e2e-owner'): Identity => ({ userId, groups: ['TENANT_OWNER'] });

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

/**
 * Minimal REST client of order-command-service (native fetch). Each call takes the caller identity;
 * by default the customer places and cancels orders and the merchant owner moves them forward,
 * which is what the RBAC of the service allows.
 */
export class OrderClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tenantId: string,
  ) {}

  async create(body: Record<string, unknown>, as: Identity = customer()): Promise<ApiResponse<CreatedOrder>> {
    return this.post<CreatedOrder>('/api/v1/orders', as, body);
  }

  async step(orderId: string, step: OrderStep, as: Identity = owner()): Promise<ApiResponse<ProblemDetail>> {
    return this.post<ProblemDetail>(`/api/v1/orders/${encodeURIComponent(orderId)}/${step}`, as);
  }

  async cancel(orderId: string, reason: string, as: Identity = customer()): Promise<ApiResponse<ProblemDetail>> {
    return this.post<ProblemDetail>(`/api/v1/orders/${encodeURIComponent(orderId)}/cancellation`, as, { reason });
  }

  private async post<T>(path: string, as: Identity, body?: unknown): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = {
      'X-Tenant-Id': this.tenantId,
      'X-User-Id': as.userId,
      'X-User-Groups': as.groups.join(','),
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
