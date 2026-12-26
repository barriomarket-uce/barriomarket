import { describe, expect, test, vi } from 'vitest';
import { type Fetch, HttpError, NetworkError, TimeoutError } from '../api/errors';
import { InvalidConfigError, loadPublicConfig } from './public-config';
import { serverUrl, setDevServerUrl } from './server-url';

const cognito = { region: 'us-east-1', userPoolId: 'pool', clientId: 'client', endpoint: 'https://cognito.example/' };
const load = (response: () => Promise<Response>) => loadPublicConfig('http://kong.example', vi.fn<Fetch>(response));

describe('public configuration', () => {
  test('comes from the API', async () => {
    const fetchFn = vi.fn<Fetch>(async () => Response.json({ cognito }));
    expect(await loadPublicConfig('http://kong.example', fetchFn)).toEqual({ cognito });
    expect(fetchFn.mock.calls[0]?.[0]).toBe('http://kong.example/api/v1/config');
  });

  test('a relative endpoint belongs to the same server', async () => {
    const config = await load(async () => Response.json({ cognito: { ...cognito, endpoint: '/dev/cognito/' } }));
    expect(config.cognito.endpoint).toBe('http://kong.example/dev/cognito/');
  });

  test('each way to fail', async () => {
    await expect(load(async () => new Response(null, { status: 503 }))).rejects.toEqual(new HttpError(503));
    await expect(load(async () => Promise.reject(new TypeError('Failed to fetch')))).rejects.toThrow(NetworkError);
    await expect(load(async () => Promise.reject(new DOMException('x', 'TimeoutError')))).rejects.toThrow(TimeoutError);
    await expect(load(async () => new Response('<html>'))).rejects.toThrow(InvalidConfigError);
    await expect(load(async () => Response.json({ cognito: { ...cognito, clientId: '' } }))).rejects.toThrow('cognito.clientId');
  });
});

describe('address of the server', () => {
  test('is the one of the page', () => {
    expect(serverUrl()).toBe('http://localhost:8088');
  });

  test('can change in development', () => {
    setDevServerUrl('http://192.168.1.20:8088/login');
    expect(serverUrl()).toBe('http://192.168.1.20:8088');
    setDevServerUrl('');
    expect(serverUrl()).toBe('http://localhost:8088');
  });

  test('never in a build', () => {
    setDevServerUrl('http://otro-sitio.example');
    vi.stubEnv('NODE_ENV', 'production');
    expect(serverUrl()).toBe('http://localhost:8088');
  });
});
