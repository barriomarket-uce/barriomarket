import { type CatalogIndex, indexOf, joinCatalog, type StoreCatalog } from '../domain/catalog.js';
import type { CatalogCache, Saved } from '../ports/catalog-cache.js';
import type { CatalogMonitor } from '../ports/catalog-monitor.js';
import type { CatalogSource, PhotoFile } from '../ports/catalog-source.js';
import { NextFlight, SingleFlight } from './single-flight.js';

/** The source fails and there is no copy to answer with. */
export class CatalogUnavailableError extends Error {
  constructor() {
    super('The catalog is not available');
  }
}

const RETRY_MS = 1000;

interface CachedIndex {
  current: string | null;
  index: Saved<CatalogIndex> | null;
}

/**
 * Reads the catalog from the cache, and from the source when there is no current copy.
 *
 * A read that started before a change never replaces a newer copy: it takes the version of the cache before reading
 * the source, and the cache only saves while that is still the version. A notice removes it.
 *
 * Requests at the same time share one read. One that found the cache empty and goes on after that read has ended makes
 * another: it returns and saves the same, and looking at the cache again would make every miss slower.
 */
export class CatalogReader {
  /** The last read of the source failed. */
  private failing = false;
  private retry?: NodeJS.Timeout;
  private closed = false;
  private readonly byVersion = new SingleFlight<StoreCatalog[]>();
  private readonly withoutCache = new NextFlight(() => this.load());

  constructor(
    private readonly source: CatalogSource,
    private readonly cache: CatalogCache,
    private readonly monitor: CatalogMonitor,
    private readonly retryMs = RETRY_MS,
  ) {}

  async index(): Promise<CatalogIndex> {
    const cached = await this.cachedIndex();
    if (cached?.index && cached.index.version === cached.current) {
      this.monitor.read('hit');
      return cached.index.value;
    }
    const loaded = await this.refresh(cached);
    if (loaded) return indexOf(loaded);
    if (!cached?.index) throw this.unavailable();
    this.monitor.read('stale');
    return cached.index.value;
  }

  /** The store that select finds in the index. Null when there is no such store. */
  async store(select: (index: CatalogIndex) => string | undefined): Promise<StoreCatalog | null> {
    const cached = await this.cachedIndex();
    if (cached?.index && cached.index.version === cached.current) {
      const tenantId = select(cached.index.value);
      const saved = tenantId === undefined ? null : await this.cachedStore(tenantId);
      if (tenantId === undefined || saved?.version === cached.current) {
        this.monitor.read('hit');
        return saved?.value ?? null;
      }
      // Redis removed the entry to make room, or the catalog changed between the two reads
    }
    const loaded = await this.refresh(cached);
    if (loaded) {
      const tenantId = select(indexOf(loaded));
      return loaded.find(({ store }) => store.tenantId === tenantId) ?? null;
    }
    if (!cached?.index) throw this.unavailable();
    const tenantId = select(cached.index.value);
    const saved = tenantId === undefined ? null : await this.cachedStore(tenantId);
    // The store exists, so without its copy the answer is not "not found"
    if (tenantId !== undefined && !saved) throw this.unavailable();
    this.monitor.read('stale');
    return saved?.value ?? null;
  }

  /** Only a photo of a published product. Null for any other name. */
  async photo(file: string): Promise<PhotoFile | null> {
    if (!(await this.index()).photos.includes(file)) return null;
    try {
      return await this.source.photo(file);
    } catch {
      throw new CatalogUnavailableError();
    }
  }

  /** After a change in the source. Fails when the cache is not available: the notice has to be sent again. */
  async invalidate(): Promise<void> {
    try {
      await this.cache.invalidate();
    } catch (error) {
      this.monitor.dependency('redis', error);
      throw error;
    }
    this.monitor.dependency('redis');
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retry);
  }

  /** Reads the source. Null when it fails, and also without trying when it was failing and there is a copy. */
  private async refresh(cached: CachedIndex | undefined): Promise<StoreCatalog[] | null> {
    if (this.failing && cached?.index) return null;
    try {
      const { catalog, direct } = await this.read();
      this.monitor.read(direct ? 'direct' : 'miss');
      return catalog;
    } catch {
      return null;
    }
  }

  private async read(): Promise<{ catalog: StoreCatalog[]; direct: boolean }> {
    const version = await this.fromCache(() => this.cache.openVersion());
    if (version === undefined) return { catalog: await this.withoutCache.run(), direct: true };
    const catalog = await this.byVersion.run(version, async () => {
      const loaded = await this.load();
      await this.fromCache(() => this.cache.save(version, indexOf(loaded), loaded));
      return loaded;
    });
    return { catalog, direct: false };
  }

  private async load(): Promise<StoreCatalog[]> {
    try {
      const catalog = joinCatalog(await this.source.load());
      this.failing = false;
      clearTimeout(this.retry);
      this.retry = undefined;
      this.monitor.dependency('strapi');
      return catalog;
    } catch (error) {
      this.failing = true;
      this.monitor.dependency('strapi', error);
      this.retryLater();
      throw error;
    }
  }

  /** While the source fails, nobody waits for it when there is a copy: these attempts find out that it works again. */
  private retryLater(): void {
    if (this.closed || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      // A failure is already in the monitor, and it starts the next attempt
      this.read().catch(() => undefined);
    }, this.retryMs).unref();
  }

  private cachedIndex(): Promise<CachedIndex | undefined> {
    return this.fromCache(() => this.cache.readIndex());
  }

  private async cachedStore(tenantId: string): Promise<Saved<StoreCatalog> | null> {
    return (await this.fromCache(() => this.cache.readStore(tenantId))) ?? null;
  }

  /** Undefined when the cache fails: the source can still answer. */
  private async fromCache<Value>(use: () => Promise<Value>): Promise<Value | undefined> {
    try {
      const value = await use();
      this.monitor.dependency('redis');
      return value;
    } catch (error) {
      this.monitor.dependency('redis', error);
      return undefined;
    }
  }

  private unavailable(): CatalogUnavailableError {
    this.monitor.read('unavailable');
    return new CatalogUnavailableError();
  }
}
