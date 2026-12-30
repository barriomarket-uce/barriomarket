import { randomUUID } from 'node:crypto';
import { createClient } from '@redis/client';
import type { CatalogIndex, StoreCatalog } from '../../domain/catalog.js';
import type { CatalogCache, Saved } from '../../ports/catalog-cache.js';

export const VERSION_KEY = 'catalog:version';
export const INDEX_KEY = 'catalog:stores';
export const storeKey = (tenantId: string) => `catalog:${tenantId}`;

/** How long a copy is current when a notice of Strapi is lost. */
export const VERSION_TTL_S = 60;
/** How long a copy can answer while Strapi fails. */
export const COPY_TTL_S = 24 * 60 * 60;

const COMMAND_TIMEOUT_MS = 250;
/** After a command without an answer, how long the next ones fail at once instead of waiting too. */
const PAUSE_MS = 1000;

// KEYS: the version, and the keys to save. ARGV: the version that the reader took, the expiry, and the values.
// The version is random and not a counter: Redis can remove any key to make room, and a counter would start again.
const SAVE = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
for i = 2, #KEYS do redis.call('SET', KEYS[i], ARGV[i + 1], 'EX', ARGV[2]) end
return 1`;

export interface RedisAddress {
  host: string;
  port: number;
}

export class RedisCache implements CatalogCache {
  private readonly client;
  private pausedUntil = 0;

  constructor(socket: RedisAddress) {
    this.client = createClient({
      socket: { ...socket, connectTimeout: 1000, reconnectStrategy: (retries) => Math.min(100 * 2 ** retries, 1000) },
      // Without Redis the commands fail at once, and Strapi answers
      disableOfflineQueue: true,
    });
    // Every command already tells its own failure. Without a listener, a lost connection would stop the process
    this.client.on('error', () => undefined);
  }

  /** Does not wait: the service works without Redis, and the client keeps trying. */
  connect(): void {
    this.client.connect().catch(() => undefined);
  }

  async readIndex(): Promise<{ current: string | null; index: Saved<CatalogIndex> | null }> {
    const [current, index] = await this.command(() => this.client.mGet([VERSION_KEY, INDEX_KEY]));
    return { current, index: parse<CatalogIndex>(index) };
  }

  async readStore(tenantId: string): Promise<Saved<StoreCatalog> | null> {
    return parse<StoreCatalog>(await this.command(() => this.client.get(storeKey(tenantId))));
  }

  async openVersion(): Promise<string> {
    // GET returns the previous value, and null when this one is the new version
    const version = randomUUID();
    const options = { condition: 'NX', GET: true, expiration: { type: 'EX', value: VERSION_TTL_S } } as const;
    return (await this.command(() => this.client.set(VERSION_KEY, version, options))) ?? version;
  }

  async save(version: string, index: CatalogIndex, stores: readonly StoreCatalog[]): Promise<boolean> {
    const savedAt = new Date().toISOString();
    const copy = (value: unknown) => JSON.stringify({ version, savedAt, value });
    const saved = await this.command(() =>
      this.client.eval(SAVE, {
        keys: [VERSION_KEY, INDEX_KEY, ...stores.map(({ store }) => storeKey(store.tenantId))],
        arguments: [version, String(COPY_TTL_S), copy(index), ...stores.map(copy)],
      }),
    );
    return saved === 1;
  }

  async invalidate(): Promise<void> {
    await this.command(() => this.client.del(VERSION_KEY));
  }

  /** Nothing is in progress by now, so there is nothing to wait for: a Redis that does not answer would hold it. */
  close(): void {
    this.client.destroy();
  }

  private async command<Value>(send: () => Promise<Value>): Promise<Value> {
    if (Date.now() < this.pausedUntil) throw new Error('Redis did not answer a moment ago');
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        this.pausedUntil = Date.now() + PAUSE_MS;
        reject(new Error(`Redis did not answer in ${COMMAND_TIMEOUT_MS} ms`));
      }, COMMAND_TIMEOUT_MS);
    });
    try {
      return await Promise.race([send(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}

function parse<Value>(text: string | null): Saved<Value> | null {
  return text === null ? null : (JSON.parse(text) as Saved<Value>);
}
