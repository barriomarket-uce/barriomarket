// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { parse } from 'yaml';
import { withoutGatewayHeaders } from '../api-docs/gateway-headers.js';
import { buildApiDocs, SERVICES, specOf } from './build-api-docs.mjs';
import { nginxMap } from './csp-hashes.mjs';

const APPS = new URL('../../', import.meta.url);
let out;
beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), 'api-docs-'));
  buildApiDocs(out);
});
afterAll(() => rmSync(out, { recursive: true, force: true }));

const read = (path) => readFileSync(path, 'utf8');

test('every service with an openapi.yaml is on the page, and its file is the one of the service', () => {
  const withSpec = readdirSync(APPS).filter((name) => existsSync(new URL(`${name}/openapi.yaml`, APPS)));
  expect(SERVICES).toEqual(withSpec);
  expect(JSON.parse(read(join(out, 'docs/api/specs.json'))).map(({ name }) => name)).toEqual(SERVICES);
  for (const service of SERVICES) expect(read(join(out, `docs/api/${service}.yaml`))).toBe(read(specOf(service)));
});

test('the page asks for files that exist, by absolute address, and has nothing that the CSP blocks', () => {
  const html = read(join(out, 'docs/api.html'));
  const addresses = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, address]) => address);
  expect(addresses.length).toBeGreaterThan(4);
  for (const address of addresses) {
    expect(address).toMatch(/^\/docs\/api\//);
    expect(() => read(join(out, address))).not.toThrow();
  }
  expect(nginxMap({ '/docs/api.html': html })).toContain('"/docs/api.html" "";');
});

test('web:build and the image take the same files', () => {
  const { targets } = JSON.parse(read(new URL('web/project.json', APPS)));
  const dockerfile = read(new URL('web/Dockerfile', APPS));
  for (const service of SERVICES) {
    expect(targets.build.inputs).toContain(`{workspaceRoot}/apps/${service}/openapi.yaml`);
    expect(dockerfile).toContain(`COPY apps/${service}/openapi.yaml apps/${service}/`);
  }
});

test.each(SERVICES)('%s: "Try it out" asks for no header that Kong writes', (service) => {
  const original = parse(read(specOf(service)));
  const spec = withoutGatewayHeaders(original);
  const headersOf = (document) =>
    Object.values(document.paths).flatMap((item) =>
      Object.values(item).flatMap((operation) =>
        (operation.parameters ?? [])
          .map((parameter) => (parameter.$ref ? document.components.parameters[parameter.$ref.split('/').pop()] : parameter))
          .filter((parameter) => parameter.in === 'header'),
      ),
    );
  // The services say so in the description of each one. The catalog is the same for everybody: it reads none
  expect(headersOf(original).some(({ description }) => description.includes('Set by Kong'))).toBe(service !== 'catalog-service');
  expect(headersOf(spec).filter(({ description }) => description.includes('Set by Kong'))).toEqual([]);
  // The only one that a client must write
  const required = headersOf(spec).filter((header) => header.required).map(({ name }) => name);
  expect(required).toEqual(service === 'order-command-service' ? ['Idempotency-Key'] : []);
  const others = (document) => headersOf(document).filter(({ description }) => !description.includes('Set by Kong'));
  expect(others(spec)).toEqual(others(original));
  expect({ ...spec, paths: Object.keys(spec.paths) }).toEqual({ ...original, paths: Object.keys(original.paths) });
});
