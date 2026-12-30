import { isUuid } from './validation/identifiers';

/**
 * Tenant of the demonstration store. It changes with every AWS account, so there is no default: a wrong one
 * would leave the orders of the store without its merchant.
 */
export function demoTenantId(env: Readonly<Record<string, string | undefined>>): string {
  const value = env.DEMO_TENANT_ID?.trim().toLowerCase();
  if (!isUuid(value)) {
    throw new Error('DEMO_TENANT_ID is missing or is not a UUID. Set it to the id of the demonstration tenant.');
  }
  return value;
}
