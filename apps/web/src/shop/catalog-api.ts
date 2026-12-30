import type { ApiClient } from '../api/api-client';
import { HttpError } from '../api/errors';
import { type Menu, parseMenu, parseStores, type Store } from './catalog';

const READ_TIMEOUT_MS = 10_000;

/** The stores and menus of catalog-service, behind Kong. */
export class CatalogApi {
  constructor(private readonly api: Pick<ApiClient, 'request'>) {}

  async stores(): Promise<Store[]> {
    return parseStores(await this.read('/api/v1/stores'));
  }

  /** The menu, with its store. Undefined if there is no such store. */
  async menu(slug: string): Promise<Menu | undefined> {
    try {
      return parseMenu(await this.read(`/api/v1/stores/${slug}/menu`));
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return undefined;
      throw error;
    }
  }

  private async read(path: string): Promise<unknown> {
    const response = await this.api.request(path, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    return response.json();
  }
}
