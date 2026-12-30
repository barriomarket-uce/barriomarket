import type { ApiClient } from '../api/api-client';
import { SessionEndedError } from '../api/errors';
import { CognitoError } from '../session/cognito';

const READ_TIMEOUT_MS = 10_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The store could not be read, so no order was sent. */
export class StoreUnavailableError extends Error {
  override name = 'StoreUnavailableError';
}

/** The stores of catalog-service, behind Kong. */
export class StoresApi {
  constructor(private readonly api: Pick<ApiClient, 'request'>) {}

  /** The id that an order needs to reach the store. It is different in each environment. */
  async tenantOf(slug: string): Promise<string> {
    try {
      const response = await this.api.request(`/api/v1/stores/${slug}`, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
      const { tenantId } = (await response.json()) as { tenantId?: unknown };
      if (typeof tenantId !== 'string' || !UUID.test(tenantId)) throw new Error('A store without tenantId');
      return tenantId;
    } catch (error) {
      // These two are about the user, not about the store
      if (error instanceof SessionEndedError || error instanceof CognitoError) throw error;
      throw new StoreUnavailableError(`The store ${slug} could not be read`, { cause: error });
    }
  }
}
