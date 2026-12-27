import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkUnchanged, findDelivered } from './delivered-order.mjs';

const ORDER = { orderId: '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b', status: 'DELIVERED', orderVersion: 7 };
const FOUND = { orderId: ORDER.orderId, version: 7 };

function answer(status, body) {
  const calls = [];
  const request = async (url, init) => {
    calls.push([url, init.headers.authorization]);
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, request };
}

test('asks for one delivered order with the token of the scan', async () => {
  const { calls, request } = answer(200, { items: [ORDER] });
  assert.deepEqual(await findDelivered('http://kong', 'Bearer t', request), FOUND);
  assert.deepEqual(calls, [['http://kong/api/v1/orders?status=DELIVERED&limit=1', 'Bearer t']]);
});

test('without delivered orders there is none, and an error is not "none"', async () => {
  assert.equal(await findDelivered('http://kong', 't', answer(200, { items: [] }).request), undefined);
  await assert.rejects(findDelivered('http://kong', 't', answer(401, {}).request), /answered 401/);
});

test('refuses an order in another status', async () => {
  await assert.rejects(findDelivered('http://kong', 't', answer(200, { items: [{ ...ORDER, status: 'PAID' }] }).request), /not a delivered order/);
});

test('the same order passes the check', async () => {
  const { calls, request } = answer(200, ORDER);
  await checkUnchanged('http://kong', 't', FOUND, request);
  assert.equal(calls[0][0], `http://kong/api/v1/orders/${ORDER.orderId}`);
});

test('another status, another version or no answer fail the check', async () => {
  await assert.rejects(checkUnchanged('http://kong', 't', FOUND, answer(200, { ...ORDER, status: 'CANCELLED' }).request), /changed/);
  await assert.rejects(checkUnchanged('http://kong', 't', FOUND, answer(200, { ...ORDER, orderVersion: 8 }).request), /version 8 now/);
  await assert.rejects(checkUnchanged('http://kong', 't', FOUND, answer(404, {}).request), /answered 404/);
});
