import type { CatalogIndex, StoreCatalog } from '../domain/catalog.js';

/** A saved copy. It is current only while its version is the one of the cache. */
export interface Saved<Value> {
  version: string;
  value: Value;
}

/** Shared by every replica. Every method fails when the cache is not available. */
export interface CatalogCache {
  /** The current version, null when there is none, and the last index, also when it is not current. */
  readIndex(): Promise<{ current: string | null; index: Saved<CatalogIndex> | null }>;
  readStore(tenantId: string): Promise<Saved<StoreCatalog> | null>;
  /** The current version, or a new one when there is none. Ask for it before reading the source. */
  openVersion(): Promise<string>;
  /** Saves everything, or nothing when the version is no longer the current one. */
  save(version: string, index: CatalogIndex, stores: readonly StoreCatalog[]): Promise<boolean>;
  /** Nothing is current after this. The copies stay, for when the source fails. */
  invalidate(): Promise<void>;
}
