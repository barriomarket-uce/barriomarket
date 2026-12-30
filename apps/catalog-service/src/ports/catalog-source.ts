import type { PublishedDocuments } from '../domain/catalog.js';

export interface PhotoFile {
  body: ReadableStream<Uint8Array>;
  length: number | null;
}

/** Where the catalog is edited. */
export interface CatalogSource {
  /** Everything that is published. Fails when any part of it cannot be read. */
  load(): Promise<PublishedDocuments>;
  /** Null when there is no such file. */
  photo(file: string): Promise<PhotoFile | null>;
}
