import { parseUuid } from '../api/uuid';
import { type Role, ROLES } from './access';

export interface SessionUser {
  username: string;
  roles: Role[];
  /** The store where they work. A customer has none (ADR-014) */
  tenantId?: string;
}

/**
 * Reads the access token to choose what to show. The signature is not checked here: Kong does it on every
 * request, and a changed token would only show an empty screen to who changed it.
 */
export function userOf(accessToken: string): SessionUser {
  const payload = accessToken.split('.')[1] ?? '';
  const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
  const claims = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  const groups = Array.isArray(claims['cognito:groups']) ? claims['cognito:groups'] : [];
  return {
    username: typeof claims['username'] === 'string' ? claims['username'] : '',
    roles: ROLES.filter((role) => groups.includes(role)),
    tenantId: parseUuid(claims['tenant_id']),
  };
}
