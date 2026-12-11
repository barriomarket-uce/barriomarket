import type { Identity } from './order-client.js';
import { sendJson, type ApiResponse, type ProblemDetail } from './http.js';

export interface Tenant {
  id: string;
  tradeName: string;
  ruc: string;
  rucType: string;
  plan: 'BASIC' | 'PRO';
  status: 'ACTIVE' | 'SUSPENDED';
  version: number;
}

/** A GLOBAL_ADMIN: its token has no tenant_id, so Kong sends no X-Tenant-Id. */
export const globalAdmin = (userId = 'e2e-admin'): Identity => ({ userId, groups: ['GLOBAL_ADMIN'] });

/**
 * Minimal REST client of auth-tenant-service (/api/v1/tenants). Like OrderClient it sends the headers
 * Kong would set: X-Tenant-Id only when the caller has a tenant.
 */
export class TenantClient {
  constructor(private readonly baseUrl: string) {}

  async register(tradeName: string, ruc: string, plan: 'BASIC' | 'PRO', as: Identity = globalAdmin()):
    Promise<ApiResponse<Tenant>> {
    return sendJson('POST', `${this.baseUrl}/api/v1/tenants`, headers(as), { tradeName, ruc, plan });
  }

  async get(tenantId: string, as: Identity, callerTenant?: string): Promise<ApiResponse<Tenant>> {
    return sendJson('GET', this.url(tenantId), headers(as, callerTenant));
  }

  async suspend(tenantId: string, as: Identity = globalAdmin()): Promise<ApiResponse<ProblemDetail>> {
    return sendJson('POST', `${this.url(tenantId)}/suspension`, headers(as));
  }

  async reactivate(tenantId: string, as: Identity = globalAdmin()): Promise<ApiResponse<ProblemDetail>> {
    return sendJson('POST', `${this.url(tenantId)}/reactivation`, headers(as));
  }

  private url(tenantId: string): string {
    return `${this.baseUrl}/api/v1/tenants/${encodeURIComponent(tenantId)}`;
  }
}

function headers(as: Identity, callerTenant?: string): Record<string, string> {
  const result: Record<string, string> = { 'X-User-Id': as.userId, 'X-User-Groups': as.groups.join(',') };
  if (callerTenant !== undefined) result['X-Tenant-Id'] = callerTenant;
  return result;
}
