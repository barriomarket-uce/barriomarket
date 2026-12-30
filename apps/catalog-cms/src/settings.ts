import { isUuid } from './validation/identifiers';

type Environment = Readonly<Record<string, string | undefined>>;

/** Shorter ones are a mistake: up.sh creates them with 48 characters. */
const MIN_SECRET_LENGTH = 32;

/**
 * Tenant of the demonstration store. It changes with every AWS account, so there is no default: a wrong one
 * would leave the orders of the store without its merchant.
 */
export function demoTenantId(env: Environment): string {
  const value = env.DEMO_TENANT_ID?.trim().toLowerCase();
  if (!isUuid(value)) {
    throw new Error('DEMO_TENANT_ID is missing or is not a UUID. Set it to the id of the demonstration tenant.');
  }
  return value;
}

/** Stores of the automated tests. Only docker-compose.e2e.yml sets it: never a Helm value (ADR-017). */
export function testStoresFile(env: Environment): string | undefined {
  return env.TEST_STORES_FILE?.trim() || undefined;
}

/** What Strapi shares with catalog-service: the token that reads the catalog, and the key that signs the notices. */
export interface CatalogServiceLink {
  readToken: string;
  noticeKey: string;
  /** Base address of catalog-service. */
  url: string;
}

export function catalogServiceLink(env: Environment): CatalogServiceLink {
  const url = env.CATALOG_SERVICE_URL?.trim();
  if (!url || !URL.canParse(url)) throw new Error('CATALOG_SERVICE_URL is missing or is not a URL.');
  return { readToken: secret(env, 'CATALOG_READ_TOKEN'), noticeKey: secret(env, 'CATALOG_NOTICE_KEY'), url };
}

function secret(env: Environment, name: string): string {
  const value = env[name]?.trim();
  if (!value || value.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} is missing or has less than ${MIN_SECRET_LENGTH} characters.`);
  }
  return value;
}
