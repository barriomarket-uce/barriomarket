import type { CatalogIndex, StoreCatalog } from '../../src/domain/catalog.js';
import type { CatalogCache, Saved } from '../../src/ports/catalog-cache.js';

/** A cache with the rules of the one in Redis. */
export class MemoryCache implements CatalogCache {
  version: string | null = null;
  index: Saved<CatalogIndex> | null = null;
  readonly stores = new Map<string, Saved<StoreCatalog>>();
  down = false;
  private versions = 0;

  async readIndex() {
    this.check();
    return { current: this.version, index: this.index };
  }
  async readStore(tenantId: string) {
    this.check();
    return this.stores.get(tenantId) ?? null;
  }
  async openVersion() {
    this.check();
    return (this.version ??= `v${(this.versions += 1)}`);
  }
  async save(version: string, index: CatalogIndex, stores: readonly StoreCatalog[]) {
    this.check();
    if (version !== this.version) return false;
    this.index = { version, value: index };
    for (const value of stores) this.stores.set(value.store.tenantId, { version, value });
    return true;
  }
  async invalidate() {
    this.check();
    this.version = null;
  }
  private check() {
    if (this.down) throw new Error('down');
  }
}
