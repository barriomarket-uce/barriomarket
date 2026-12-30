import { randomUUID } from 'node:crypto';
import type { GeoPoint } from './geo.js';
import { sendJson, type ApiResponse, type ProblemDetail } from './http.js';
import { LA_ESPIGA, type Store } from './stores.js';

export type { ApiResponse, ProblemDetail } from './http.js';

/** Order transitions without a body (POST /api/v1/orders/{id}/<step>); cancellation and rejection have their own methods. */
export type OrderStep = 'payment-confirmation' | 'acceptance' | 'ready';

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
export const staff = (userId = 'e2e-staff'): Identity => ({ userId, groups: ['TENANT_STAFF'] });

/**
 * The headers of a caller. Only a merchant has a tenant: the token of a customer has no tenant_id, so Kong
 * sends none (BM-57).
 */
export function identityHeaders(as: Identity, tenantId: string): Record<string, string> {
  const merchant = as.groups.some((group) => group === 'TENANT_OWNER' || group === 'TENANT_STAFF');
  return { ...(merchant && { 'X-Tenant-Id': tenantId }), 'X-User-Id': as.userId, 'X-User-Groups': as.groups.join(',') };
}

/** Body of POST /api/v1/orders with two units of a product of the store. The server puts the prices and the pickup. */
export function newOrderRequest(dropOff: GeoPoint, { tenantId, sku }: Pick<Store, 'tenantId' | 'sku'> = LA_ESPIGA): Record<string, unknown> {
  return {
    tenantId,
    lines: [{ productId: sku, quantity: 2 }],
    deliveryAddress: { street: 'Av. Amazonas N24-03', reference: 'E2E', lat: dropOff.lat, lon: dropOff.lon },
  };
}

/** Every order is another request, unless the test repeats a key. */
export const idempotencyHeader = (key: string = randomUUID()): Record<string, string> => ({ 'Idempotency-Key': key });

/**
 * Minimal REST client of order-command-service (native fetch). Each call takes the caller identity;
 * a merchant is of the tenant of the client. By default the customer places and cancels orders, the merchant owner moves them forward and the
 * merchant staff rejects them, which is what the RBAC of the service allows.
 */
export class OrderClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tenantId: string,
  ) {}

  async create(body: Record<string, unknown>, as: Identity = customer()): Promise<ApiResponse<CreatedOrder & ProblemDetail>> {
    return this.post<CreatedOrder & ProblemDetail>('/api/v1/orders', as, body, idempotencyHeader());
  }

  async step(orderId: string, step: OrderStep, as: Identity = owner()): Promise<ApiResponse<ProblemDetail>> {
    return this.post<ProblemDetail>(`/api/v1/orders/${encodeURIComponent(orderId)}/${step}`, as);
  }

  async cancel(orderId: string, reason: string, as: Identity = customer()): Promise<ApiResponse<ProblemDetail>> {
    return this.post<ProblemDetail>(`/api/v1/orders/${encodeURIComponent(orderId)}/cancellation`, as, { reason });
  }

  async reject(orderId: string, reason: string, as: Identity = staff()): Promise<ApiResponse<ProblemDetail>> {
    return this.post<ProblemDetail>(`/api/v1/orders/${encodeURIComponent(orderId)}/rejection`, as, { reason });
  }

  private async post<T>(path: string, as: Identity, body?: unknown, headers = {}): Promise<ApiResponse<T>> {
    return sendJson<T>('POST', `${this.baseUrl}${path}`, { ...identityHeaders(as, this.tenantId), ...headers }, body);
  }
}
