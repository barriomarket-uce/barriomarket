import type { GeoPoint } from './geo.js';
import { sendJson, type ApiResponse, type ProblemDetail } from './http.js';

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

/** Body of POST /api/v1/orders with one line, picked up at the given point. OrderClient adds the store. */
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
 * the customer buys in the store of the client. By default the customer places and cancels orders, the merchant owner moves them forward and the
 * merchant staff rejects them, which is what the RBAC of the service allows.
 */
export class OrderClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tenantId: string,
  ) {}

  async create(body: Record<string, unknown>, as: Identity = customer()): Promise<ApiResponse<CreatedOrder>> {
    return this.post<CreatedOrder>('/api/v1/orders', as, { tenantId: this.tenantId, ...body });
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

  private async post<T>(path: string, as: Identity, body?: unknown): Promise<ApiResponse<T>> {
    return sendJson<T>('POST', `${this.baseUrl}${path}`, identityHeaders(as, this.tenantId), body);
  }
}
