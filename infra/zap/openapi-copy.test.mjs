import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';
import { scanCopy } from './openapi-copy.mjs';

const TARGET = 'http://host.docker.internal:18180';
const ORDER = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
// The ones of zap-scan.sh, read from it: a new API there is also tested here
const script = readFileSync(new URL('../../scripts/academy/zap-scan.sh', import.meta.url), 'utf8');
const list = (name) => new RegExp(`^${name}="(.*)"$`, 'm').exec(script)[1].split(',');
const specOf = (api) => readFileSync(new URL(`../../apps/${api}/openapi.yaml`, import.meta.url), 'utf8');
const isOrderId = (value) => value?.name === 'orderId' && value.in === 'path';

/** Every object of a value, at any depth. */
function* objects(value) {
  if (value === null || typeof value !== 'object') return;
  yield value;
  for (const child of Object.values(value)) yield* objects(child);
}

test('zap-scan.sh scans the four APIs, and three of them with an order', () => {
  assert.deepEqual(list('APIS'), ['order-command-service', 'order-query-service', 'auth-tenant-service', 'tracking-service']);
  assert.deepEqual(list('ORDER_APIS'), ['order-command-service', 'order-query-service', 'tracking-service']);
});

for (const api of list('APIS')) {
  test(`${api}: without an order, only the server changes`, () => {
    const expected = parse(specOf(api));
    expected.servers[0].url = `${TARGET}/`;
    assert.deepEqual(parse(scanCopy(specOf(api), TARGET)), expected);
  });
}

for (const [api, count] of [['order-command-service', 5], ['order-query-service', 1], ['tracking-service', 1]]) {
  test(`${api}: the order is the example of every orderId of a path, and nothing else changes`, () => {
    const expected = parse(specOf(api));
    expected.servers[0].url = `${TARGET}/`;
    const parameters = [...objects(expected)].filter(isOrderId);
    assert.equal(parameters.length, count);
    for (const parameter of parameters) parameter.example = ORDER;
    assert.deepEqual(parse(scanCopy(specOf(api), TARGET, ORDER)), expected);
  });
}

test('auth-tenant-service has no orderId: it refuses the order', () => {
  assert.throws(() => scanCopy(specOf('auth-tenant-service'), TARGET, ORDER), /no orderId/);
});

test('refuses a spec without the relative server', () => {
  for (const text of ['paths: {}\n', 'servers: []\n', 'servers:\n  - url: https://other.example/\n', 'servers:\n  - url: /\n  - url: /v2\n']) {
    assert.throws(() => scanCopy(text, 'http://x'), /one server/);
  }
});
