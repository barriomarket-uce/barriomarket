import { expect, test, vi } from 'vitest';
import { HttpError, NetworkError, SessionEndedError } from '../api/errors';
import { CognitoError } from '../session/cognito';
import { StoresApi, StoreUnavailableError } from './stores-api';

const TENANT = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90';

test('gives the tenant of the store', async () => {
  const request = vi.fn(async () => Response.json({ slug: 'la-espiga', tenantId: TENANT }));
  expect(await new StoresApi({ request }).tenantOf('la-espiga')).toBe(TENANT);
  expect(request).toHaveBeenCalledExactlyOnceWith('/api/v1/stores/la-espiga', { signal: expect.any(AbortSignal) });
});

test.each([[new NetworkError('x')], [new HttpError(404)], [new HttpError(503)]])('%s: the store is not available', async (error) => {
  await expect(new StoresApi({ request: vi.fn().mockRejectedValue(error) }).tenantOf('x')).rejects.toThrow(StoreUnavailableError);
});

test.each([[() => Response.json({})], [() => Response.json({ tenantId: 'la-espiga' })], [() => new Response('<html>')]])(
  'an answer without the id is not an order without store (%#)',
  async (answer) => {
    await expect(new StoresApi({ request: async () => answer() }).tenantOf('x')).rejects.toThrow(StoreUnavailableError);
  },
);

test.each([[new SessionEndedError('x')], [new CognitoError('InternalErrorException', '', 500)]])('%s keeps its own error', async (error) => {
  await expect(new StoresApi({ request: vi.fn().mockRejectedValue(error) }).tenantOf('x')).rejects.toBe(error);
});
