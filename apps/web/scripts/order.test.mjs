// @vitest-environment node
import { beforeEach, expect, test, vi } from 'vitest';
import { localUrl, moveOrder, signIn } from './order.mjs';

const SERVER = 'http://localhost:8088';
const ID = '1a2b3c4d-0000-4000-8000-000000000001';
let endpoint;
const fetchFn = vi.fn();

beforeEach(() => {
  endpoint = '/dev/cognito/';
  fetchFn.mockReset().mockImplementation(async (url) => {
    if (url.pathname === '/api/v1/config') return Response.json({ cognito: { clientId: 'c', endpoint } });
    if (url.pathname === '/dev/cognito/') return Response.json({ AuthenticationResult: { AccessToken: 'token' } });
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', fetchFn);
});

test('only this computer', () => {
  for (const url of [SERVER, 'http://127.0.0.1:8088', 'http://[::1]:8088']) expect(localUrl('/x', url).pathname).toBe('/x');
  for (const url of ['http://192.168.1.5:8088', 'https://example.com', 'http://localhost.example.com', 'http://localhost@example.com', 'file:///x']) {
    expect(() => localUrl('/x', url)).toThrow();
  }
});

test('never sends the password to the endpoint of another computer', async () => {
  endpoint = 'https://cognito-idp.us-east-1.amazonaws.com/';
  await expect(signIn(SERVER, 'demo-owner', 'p')).rejects.toThrow('Only for the local stack');
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test('moves the order as the store', async () => {
  const token = await signIn(SERVER, 'demo-owner', 'p');
  await moveOrder(SERVER, token, 'pay', ID);
  await moveOrder(SERVER, token, 'reject', ID, 'Sin harina');
  const [pay, reject] = fetchFn.mock.calls.slice(2);
  expect(pay[0].pathname).toBe(`/api/v1/orders/${ID}/payment-confirmation`);
  expect(pay[1]).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer token' } });
  expect(reject[1].body).toBe('{"reason":"Sin harina"}');
});

test('refuses another step, an id that is not one and an answer that is an error', async () => {
  await expect(moveOrder(SERVER, 't', 'deliver', ID)).rejects.toThrow('Unknown step');
  await expect(moveOrder(SERVER, 't', 'pay', '1a2b3c4d')).rejects.toThrow('complete UUID');
  expect(fetchFn).not.toHaveBeenCalled();
  fetchFn.mockResolvedValue(new Response('conflict', { status: 409 }));
  await expect(moveOrder(SERVER, 't', 'accept', ID)).rejects.toThrow('409 conflict');
});
