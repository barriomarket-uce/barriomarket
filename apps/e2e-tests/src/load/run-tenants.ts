import { createHash } from 'node:crypto';

/**
 * Start of every tenant of a run of infra/k6/order-dispatch-load.js: a UUID whose first two groups come from
 * the SHA-256 of the run id. The k6 script applies the same rule.
 */
export function tenantPrefix(runId: string): string {
  const hash = createHash('sha256').update(runId).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-`;
}
