import { type Fetch, HttpError, NetworkError, send } from '../api/errors';

export interface CognitoConfig {
  region: string;
  userPoolId: string;
  clientId: string;
  /** Absolute URL */
  endpoint: string;
}

export interface PublicConfig {
  cognito: CognitoConfig;
}

export class InvalidConfigError extends Error {
  override name = 'InvalidConfigError';
}

const TIMEOUT_MS = 10_000;

/** GET /api/v1/config of auth-tenant-service. */
export async function loadPublicConfig(server: string, fetchFn: Fetch): Promise<PublicConfig> {
  const response = await send(fetchFn, `${server}/api/v1/config`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(
    (error: unknown) => {
      throw error instanceof DOMException ? new NetworkError('Timeout', { cause: error }) : error;
    },
  );
  if (!response.ok) throw new HttpError(response.status);
  const body: unknown = await response.json().catch(() => undefined);
  const cognito = (body as { cognito?: Partial<Record<keyof CognitoConfig, unknown>> } | undefined)?.cognito;
  const text = (name: keyof CognitoConfig): string => {
    const value = cognito?.[name];
    if (typeof value !== 'string' || value === '') throw new InvalidConfigError(`cognito.${name} is missing`);
    return value;
  };
  return {
    cognito: {
      region: text('region'),
      userPoolId: text('userPoolId'),
      clientId: text('clientId'),
      // Relative in local development: the token issuer is behind the same Kong
      endpoint: new URL(text('endpoint'), server).href,
    },
  };
}
