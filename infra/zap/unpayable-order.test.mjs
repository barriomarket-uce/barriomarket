import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUnpayable } from './unpayable-order.mjs';

const ORDER = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const CANCELLED = [409, { code: 'ORDER_NOT_PAYABLE', reason: 'CANCELLED' }];
const UNKNOWN = [404, { code: 'ORDER_NOT_FOUND' }];
const DECLINED = [402, { code: 'CARD_DECLINED' }];

/** A gateway whose payments answer these, in turn; the last one repeats. */
function gateway(payments, { created = 201 } = {}) {
  const calls = [];
  const request = async (url, init) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    calls.push({ path, authorization: init.headers.authorization, body: init.body && JSON.parse(init.body) });
    if (path.startsWith('/stores/')) return Response.json({ tenantId: 't1', location: { lat: -0.18, lon: -78.47 } });
    if (path === '/orders') return Response.json({ orderId: ORDER }, { status: created });
    if (path.endsWith('/cancellation')) return new Response(null, { status: 204 });
    const [status, body] = payments.length > 1 ? payments.shift() : payments[0];
    return Response.json(body, { status });
  };
  return { calls, options: { request, eventsMs: 40, pauseMs: 1 } };
}

test('cancels an order without paying it, and waits until it cannot be paid', async () => {
  const { calls, options } = gateway([UNKNOWN, DECLINED, CANCELLED]);
  assert.equal(await createUnpayable('http://kong', 'Bearer t', options), ORDER);
  assert.deepEqual(calls.map(({ path }) => path), ['/stores/la-espiga', '/orders', `/orders/${ORDER}/cancellation`, '/payments', '/payments', '/payments']);
  assert.ok(calls.every(({ authorization }) => authorization === 'Bearer t'));
  // Never with a card that charges
  for (const { path, body } of calls) if (path === '/payments') assert.equal(body.card.number, '4000000000000002');
});

for (const [name, answer] of [
  ['an order that was charged', [201, { code: 'PAYMENT_APPROVED' }]],
  ['an order that is closed for another reason', [409, { code: 'ORDER_NOT_PAYABLE', reason: 'ALREADY_PAID' }]],
  ['a cancellation that never arrives', DECLINED],
  ['an order that never arrives', UNKNOWN],
  ['a user of another group', [403, {}]],
  ['a service that is not there', [503, {}]],
]) {
  test(`refuses ${name}`, async () => {
    await assert.rejects(createUnpayable('http://kong', 't', gateway([answer]).options), new RegExp(`answered ${answer[0]}`));
  });
}

test('without the order, nothing is paid', async () => {
  const { calls, options } = gateway([CANCELLED], { created: 409 });
  await assert.rejects(createUnpayable('http://kong', 't', options), /\/orders answered 409/);
  assert.ok(calls.every(({ path }) => path !== '/payments'));
});
