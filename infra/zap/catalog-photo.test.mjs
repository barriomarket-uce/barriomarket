import assert from 'node:assert/strict';
import { test } from 'node:test';
import { photoOf } from './catalog-photo.mjs';

const answers = (status, body) => async (url, { headers }) => {
  assert.equal(url, 'http://gateway/api/v1/products/SKU-1');
  assert.equal(headers.authorization, 'Bearer x');
  return { ok: status === 200, status, json: async () => body };
};

test('the name of the file, without its version', async () => {
  const request = answers(200, { photoUrl: '/api/v1/catalog/photos/bread_1a.webp?v=2' });
  assert.equal(await photoOf('http://gateway', 'SKU-1', 'Bearer x', request), 'bread_1a.webp');
});

test('no photo or no product is an error', async () => {
  await assert.rejects(photoOf('http://gateway', 'SKU-1', 'Bearer x', answers(200, { photoUrl: null })), /no photo/);
  await assert.rejects(photoOf('http://gateway', 'SKU-1', 'Bearer x', answers(404, {})), /answered 404/);
});
