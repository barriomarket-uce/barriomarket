import { beforeEach, describe, expect, test, vi } from 'vitest';
import { Session } from '../session/session';
import { fakeCognito, fakeToken } from '../session/testing';
import { ApiClient } from './api-client';
import { type Fetch, ForbiddenError, HttpError, NetworkError, SessionEndedError } from './errors';

const OLD = fakeToken(['CUSTOMER'], 'old');
const NEW = fakeToken(['CUSTOMER'], 'new');
const SERVER = 'http://server.example';

const cognito = fakeCognito();
let session: Session;
let fetchFn: ReturnType<typeof vi.fn<Fetch>>;
let api: ApiClient;

const tokenOf = (init?: RequestInit) => new Headers(init?.headers).get('authorization')?.replace('Bearer ', '');

beforeEach(async () => {
  cognito.signIn.mockResolvedValue({ accessToken: OLD, refreshToken: 'r', expiresInSeconds: 3600 });
  cognito.refresh.mockReset().mockResolvedValue({ accessToken: NEW, expiresInSeconds: 3600 });
  session = new Session(cognito, sessionStorage);
  await session.signIn('ana', 'p');
  fetchFn = vi.fn<Fetch>();
  api = new ApiClient(SERVER, session, fetchFn);
});

test('adds the token and keeps the other headers', async () => {
  fetchFn.mockResolvedValue(Response.json([]));
  await api.request('/api/v1/orders', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
  const [url, init] = fetchFn.mock.calls[0] ?? [];
  expect(url).toBe(`${SERVER}/api/v1/orders`);
  expect(tokenOf(init)).toBe(OLD);
  expect(init).toMatchObject({ method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
});

test.each(['https://otro-sitio.example/api/', '//otro-sitio', '@otro-sitio/api/'])('never sends the token to %s', async (path) => {
  await expect(api.request(path)).rejects.toThrow('Not a path of the API');
  expect(fetchFn).not.toHaveBeenCalled();
});

describe('401', () => {
  test('renews once and repeats the same request', async () => {
    fetchFn.mockImplementation(async (_, init) => new Response(null, { status: tokenOf(init) === NEW ? 200 : 401 }));
    const response = await api.request('/api/v1/orders', { method: 'POST', body: '{"a":1}' });
    expect(response.status).toBe(200);
    expect(fetchFn.mock.calls.map(([, init]) => init?.body)).toEqual(['{"a":1}', '{"a":1}']);
  });

  test('simultaneous requests share the renewal', async () => {
    fetchFn.mockImplementation(async (_, init) => new Response(null, { status: tokenOf(init) === NEW ? 200 : 401 }));
    await Promise.all(Array.from({ length: 5 }, () => api.request('/api/v1/orders')));
    expect(cognito.refresh).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledTimes(10);
  });

  test('a second 401 ends the session', async () => {
    fetchFn.mockImplementation(async () => new Response(null, { status: 401 }));
    await expect(api.request('/api/v1/orders')).rejects.toThrow(SessionEndedError);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(session.getState()).toEqual({ status: 'signed-out', ended: 'expired' });
  });
});

describe('a request that is sent once', () => {
  const once = () => api.request('/api/v1/payments', { method: 'POST', body: '{"card":1}', once: true });

  test('a 401 renews the session and does not repeat it', async () => {
    fetchFn.mockImplementation(async (_, init) => new Response(null, { status: tokenOf(init) === NEW ? 200 : 401 }));
    await expect(once()).rejects.toMatchObject({ status: 401 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[1]).not.toHaveProperty('once');
    expect(session.getState().status).toBe('signed-in');
    // The next one, which the user sends, has the new token
    expect((await once()).status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  test('a 401 when the session is over ends it, and does not repeat it either', async () => {
    fetchFn.mockImplementation(async () => new Response(null, { status: 401 }));
    cognito.refresh.mockRejectedValue(new SessionEndedError('over'));
    await expect(once()).rejects.toThrow(SessionEndedError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  test('a 401 without network to renew is still a 401: the gateway refused the request', async () => {
    fetchFn.mockImplementation(async () => new Response(null, { status: 401 }));
    cognito.refresh.mockRejectedValue(new NetworkError());
    await expect(once()).rejects.toMatchObject({ status: 401 });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  test('without an answer it is not repeated', async () => {
    fetchFn.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(once()).rejects.toThrow(NetworkError);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

test('403 does not end the session or renew the token', async () => {
  fetchFn.mockResolvedValue(new Response(null, { status: 403 }));
  await expect(api.request('/api/v1/tenants/1')).rejects.toThrow(ForbiddenError);
  expect(session.getState().status).toBe('signed-in');
  expect(cognito.refresh).not.toHaveBeenCalled();
});

test('a 503 says how long to wait, and the address of a WebSocket follows the server', async () => {
  const failure = (retryAfter: string) => {
    fetchFn.mockResolvedValueOnce(new Response(null, { status: 503, headers: { 'Retry-After': retryAfter } }));
    return expect(api.request('/api/v1/orders')).rejects;
  };
  await failure('2').toMatchObject({ status: 503, retryAfterMs: 2_000 });
  await failure('soon').toMatchObject({ status: 503, retryAfterMs: undefined });
  expect(api.webSocketUrl('/ws/v1/tracking')).toBe('ws://server.example/ws/v1/tracking');
  expect(new ApiClient('https://server.example', session, fetchFn).webSocketUrl('/ws/v1/tracking')).toBe('wss://server.example/ws/v1/tracking');
});

test('other failures keep the session too', async () => {
  fetchFn.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(api.request('/api/v1/orders')).rejects.toEqual(new HttpError(503));
  fetchFn.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(api.request('/api/v1/orders')).rejects.toThrow(NetworkError);
  expect(session.getState().status).toBe('signed-in');
});

test.each([
  ['application/problem+json', '{"title":"Trip already started"}', 'Trip already started'],
  ['application/problem+json;charset=UTF-8', 'not JSON', undefined],
  ['application/json', '{"title":"Of the gateway"}', undefined],
])('the title of a problem, from %s', async (type, body, title) => {
  fetchFn.mockResolvedValue(new Response(body, { status: 409, headers: { 'Content-Type': type } }));
  await expect(api.request('/api/v1/orders')).rejects.toMatchObject({ status: 409, title });
});
