import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';
import { withServer } from './server-url.mjs';

const TARGET = 'http://host.docker.internal:18180';
// The ones of zap-scan.sh, read from it: a new API there is also tested here
const script = readFileSync(new URL('../../scripts/academy/zap-scan.sh', import.meta.url), 'utf8');
const apis = /^APIS="(.*)"$/m.exec(script)[1].split(',');

test('zap-scan.sh scans the four APIs', () => {
  assert.deepEqual(apis, ['order-command-service', 'order-query-service', 'auth-tenant-service', 'tracking-service']);
});

for (const api of apis) {
  test(`${api}: only the server changes`, () => {
    const text = readFileSync(new URL(`../../apps/${api}/openapi.yaml`, import.meta.url), 'utf8');
    const { servers, ...rest } = parse(withServer(text, TARGET));
    const original = parse(text);
    assert.deepEqual(servers, [{ ...original.servers[0], url: `${TARGET}/` }]);
    delete original.servers;
    assert.deepEqual(rest, original);
  });
}

test('the url can come before or after the description', () => {
  assert.equal(withServer('servers:\n- description: Kong\n  url: /\npaths: {}\n', 'http://x'), 'servers:\n- description: Kong\n  url: http://x/\npaths: {}\n');
  assert.equal(withServer('servers:\n  - url: "/"\n    description: Kong\npaths: {}\n', 'http://x'), 'servers:\n  - url: http://x/\n    description: Kong\npaths: {}\n');
});

test('refuses a spec without that server', () => {
  for (const text of ['paths: {}\n', 'servers:\n  - url: https://other.example/\npaths: {}\n', 'servers:\n  - url: /\n  - url: /v2\npaths: {}\n', 'servers: []\npaths:\n  /a:\n    url: /\n']) {
    assert.throws(() => withServer(text, 'http://x'), /one server/);
  }
});
