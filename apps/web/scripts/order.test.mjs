// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { localUrl, moveOrder, payOrder, signIn } from './order.mjs';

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
afterEach(() => vi.useRealTimers());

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
  await moveOrder(SERVER, token, 'accept', ID);
  await moveOrder(SERVER, token, 'reject', ID, 'Sin harina');
  const [accept, reject] = fetchFn.mock.calls.slice(2);
  expect(accept[0].pathname).toBe(`/api/v1/orders/${ID}/acceptance`);
  expect(accept[1]).toMatchObject({ method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer token' } });
  expect(reject[1].body).toBe('{"reason":"Sin harina"}');
});

/** The answers of payment-service and of the order, in turn. The last one repeats. */
function answering(payments, orders) {
  const take = (list) => (list.length > 1 ? list.shift() : list[0]);
  fetchFn.mockImplementation(async (url) =>
    url.pathname === '/api/v1/payments' ? new Response(null, { status: take(payments) }) : Response.json({ status: take(orders) }),
  );
}
const asked = (path) => fetchFn.mock.calls.filter(([url]) => url.pathname === path);

test('the customer pays: repeats the 404 of a new order, and waits until it is paid', async () => {
  vi.useFakeTimers();
  answering([404, 404, 201], ['CREATED', 'CREATED', 'PAID']);
  const paid = payOrder(SERVER, 'token', ID);
  await vi.advanceTimersByTimeAsync(2_000);
  await paid;
  expect(asked('/api/v1/payments')).toHaveLength(3);
  expect(JSON.parse(asked('/api/v1/payments')[0][1].body)).toMatchObject({ orderId: ID, card: { number: '4242424242424242' } });
  expect(asked(`/api/v1/orders/${ID}`)).toHaveLength(3);
});

test.each([
  ['an order that nobody knows', [404], [], 'Is it of this customer?'],
  ['a payment that never reaches the order', [201], ['CREATED'], 'the order is not paid yet'],
  ['an order that was cancelled', [201], ['CANCELLED'], 'the payment is given back'],
  ['an order that cannot be paid', [409], [], 'answered 409'],
])('%s is an error', async (_, payments, orders, message) => {
  vi.useFakeTimers();
  answering(payments, orders);
  const failed = expect(payOrder(SERVER, 'token', ID)).rejects.toThrow(message);
  await vi.advanceTimersByTimeAsync(40_000);
  await failed;
});

test('refuses another step, an id that is not one and an answer that is an error', async () => {
  await expect(moveOrder(SERVER, 't', 'deliver', ID)).rejects.toThrow('Unknown step');
  await expect(moveOrder(SERVER, 't', 'pay', ID)).rejects.toThrow('Unknown step');
  await expect(payOrder(SERVER, 't', '1a2b3c4d')).rejects.toThrow('complete UUID');
  await expect(moveOrder(SERVER, 't', 'accept', '1a2b3c4d')).rejects.toThrow('complete UUID');
  expect(fetchFn).not.toHaveBeenCalled();
  fetchFn.mockResolvedValue(new Response('conflict', { status: 409 }));
  await expect(moveOrder(SERVER, 't', 'accept', ID)).rejects.toThrow('409 conflict');
});
