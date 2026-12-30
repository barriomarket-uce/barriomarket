import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNotPayable } from './payment-check.mjs';

const ORDER = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const answer = (status, body) => async () => new Response(JSON.stringify(body), { status });

test('pays the order once with the token of the scan, and accepts only the expected 409', async () => {
  const calls = [];
  await checkNotPayable('http://kong', 'Bearer t', ORDER, async (url, init) => {
    calls.push([init.method, url, init.headers.authorization, JSON.parse(init.body).orderId]);
    return answer(409, { code: 'ORDER_NOT_PAYABLE', reason: 'ALREADY_PAID' })();
  });
  assert.deepEqual(calls, [['POST', 'http://kong/api/v1/payments', 'Bearer t', ORDER]]);
});

for (const [name, status, body] of [
  ['the order of another customer', 404, { code: 'ORDER_NOT_FOUND' }],
  ['an order that was charged now', 201, { code: 'PAYMENT_APPROVED' }],
  ['an order that was charged before', 200, { code: 'PAYMENT_APPROVED' }],
  ['a cancelled order', 409, { code: 'ORDER_NOT_PAYABLE', reason: 'CANCELLED' }],
  ['a user of another group', 403, {}],
  ['no token', 401, {}],
  ['a service that is not there', 503, {}],
]) {
  test(`refuses ${name}`, async () => {
    await assert.rejects(checkNotPayable('http://kong', 't', ORDER, answer(status, body)), new RegExp(`answered ${status} `));
  });
}
