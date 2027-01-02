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

test('zap-scan.sh scans the seven APIs, and three of them with an order', () => {
  assert.deepEqual(list('APIS'), ['order-command-service', 'order-query-service', 'auth-tenant-service', 'tracking-service', 'catalog-service', 'inventory-service', 'payment-service']);
  assert.deepEqual(list('ORDER_APIS'), ['order-command-service', 'order-query-service', 'tracking-service']);
});

for (const api of list('APIS')) {
  test(`${api}: without an order, only the server changes`, () => {
    const expected = parse(specOf(api));
    expected.servers[0].url = `${TARGET}/`;
    assert.deepEqual(parse(scanCopy(specOf(api), TARGET)), expected);
  });
}

for (const [api, count] of [['order-command-service', 4], ['order-query-service', 1], ['tracking-service', 1]]) {
  test(`${api}: the order is the example of every orderId of a path, and nothing else changes`, () => {
    const expected = parse(specOf(api));
    expected.servers[0].url = `${TARGET}/`;
    const parameters = [...objects(expected)].filter(isOrderId);
    assert.equal(parameters.length, count);
    for (const parameter of parameters) parameter.example = ORDER;
    assert.deepEqual(parse(scanCopy(specOf(api), TARGET, { orderId: ORDER })), expected);
  });
}

test('auth-tenant-service has no orderId: it refuses the order', () => {
  assert.throws(() => scanCopy(specOf('auth-tenant-service'), TARGET, { orderId: ORDER }), /no orderId/);
});

test('catalog-service: the photo is the example, and the store and the product already have a real one', () => {
  const copy = parse(scanCopy(specOf('catalog-service'), TARGET, { file: 'bread_1a2b.webp' }));
  const [file] = copy.paths['/api/v1/catalog/photos/{file}'].get.parameters;
  assert.equal(file.example, 'bread_1a2b.webp');
  // Of the demonstration stores (apps/catalog-cms/src/seed)
  const stores = JSON.parse(readFileSync(new URL('../../apps/catalog-cms/src/seed/stores.json', import.meta.url), 'utf8'));
  const store = stores.find(({ slug }) => slug === copy.components.parameters.Slug.example);
  const [sku] = copy.paths['/api/v1/products/{sku}'].get.parameters;
  assert.ok(JSON.stringify(store).includes(`"${sku.example}"`));
});

test('inventory-service: the product is one that no store sells', () => {
  assert.ok(script.includes('copy_args+=("sku=SKU-ZAP")'));
  const copy = parse(scanCopy(specOf('inventory-service'), TARGET, { sku: 'SKU-ZAP' }));
  const { parameters } = copy.paths['/api/v1/inventory/{sku}'].put;
  assert.equal(parameters.find(({ name }) => name === 'sku').example, 'SKU-ZAP');
  assert.ok(!readFileSync(new URL('../../apps/catalog-cms/src/seed/stores.json', import.meta.url), 'utf8').includes('SKU-ZAP'));
});

const AVAILABILITY = '/api/v1/inventory/stores/{storeId}/availability';

test('inventory-service as a customer: only its route, with a real store, and nothing else changes', () => {
  assert.ok(script.includes(`copy_args+=("only=${AVAILABILITY.slice(1)}" "storeId=\${STORE_ID}")`));
  const expected = parse(specOf('inventory-service'));
  expected.servers[0].url = `${TARGET}/`;
  expected.paths = { [AVAILABILITY]: expected.paths[AVAILABILITY] };
  expected.paths[AVAILABILITY].get.parameters.find(({ name }) => name === 'storeId').example = ORDER;
  assert.deepEqual(parse(scanCopy(specOf('inventory-service'), TARGET, { only: AVAILABILITY.slice(1), storeId: ORDER })), expected);
});

test('refuses a path that the spec does not have', () => {
  assert.throws(() => scanCopy(specOf('inventory-service'), TARGET, { only: 'api/v1/nothing' }), /no path/);
});

test('payment-service: the order is the example of the path and of the body, and nothing else changes', () => {
  assert.ok(script.includes('copy_args+=("orderId=${CANCELLED_ORDER_ID}" "body.orderId=${CANCELLED_ORDER_ID}")'));
  const expected = parse(specOf('payment-service'));
  expected.servers[0].url = `${TARGET}/`;
  expected.paths['/api/v1/payments/{orderId}'].get.parameters.find(isOrderId).example = ORDER;
  expected.components.schemas.PaymentRequest.properties.orderId.example = ORDER;
  assert.deepEqual(parse(scanCopy(specOf('payment-service'), TARGET, { orderId: ORDER, 'body.orderId': ORDER })), expected);
});

test('refuses a property that no request body has', () => {
  assert.throws(() => scanCopy(specOf('payment-service'), TARGET, { 'body.amount': '1.00' }), /no body.amount/);
  assert.throws(() => scanCopy(specOf('catalog-service'), TARGET, { 'body.orderId': ORDER }), /no body.orderId/);
});

test('refuses a spec without the relative server', () => {
  for (const text of ['paths: {}\n', 'servers: []\n', 'servers:\n  - url: https://other.example/\n', 'servers:\n  - url: /\n  - url: /v2\n']) {
    assert.throws(() => scanCopy(text, 'http://x'), /one server/);
  }
});
