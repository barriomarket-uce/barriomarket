// ROUTES against the values of the cluster, and the CORS plugin against the template of the chart.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';
import { clusterKongEnv } from './cluster-env.mjs';
import { CONNECT_TIMEOUT_MS, corsConfig, declarativeConfig, kongPaths, ROUTES } from './declarative-config.mjs';
import { pluginConfigs } from './gateway-plugins.mjs';

const VALUES = new URL('../helm/values/academy/', import.meta.url);
const CHART = new URL('../helm/bm-service/', import.meta.url);
const CORS_TEMPLATE = new URL('../helm/bm-service/templates/kongplugin-cors.yaml', import.meta.url);

function routesOfTheCluster() {
  return readdirSync(VALUES).flatMap((file) => {
    const { ingress } = parse(readFileSync(new URL(file, VALUES), 'utf8')) ?? {};
    const routes = (block, isPublic) =>
      block?.enabled
        ? block.paths.map(({ path, pathType }) => ({
            service: file.replace('.yaml', ''),
            path,
            pathType,
            methods: block.methods ?? [],
            ...(isPublic ? { public: true } : {}),
            plugins: block.plugins,
            corsOrigins: block.cors?.origins ?? [],
          }))
        : [];
    return [...routes(ingress, false), ...routes(ingress?.public, true)];
  });
}

const byPath = (a, b) => `${a.path} ${a.service}`.localeCompare(`${b.path} ${b.service}`);

test('the local routes are the ones of the Helm values', () => {
  assert.deepEqual([...ROUTES].sort(byPath), routesOfTheCluster().sort(byPath));
});

test('a route that covers the paths of others has no methods', () => {
  for (const route of ROUTES.filter(({ path }) => path === '/')) assert.deepEqual(route.methods, []);
});

test('every route of the API has the security headers, and the web keeps the ones of nginx', () => {
  for (const { service, path, plugins } of ROUTES) {
    assert.equal(plugins.includes('bm-security-headers'), path !== '/', `${service} ${path}`);
  }
  // Both lists are the same: a header leaves once, whether the service sends it or not
  const { plugin, config } = pluginConfigs('a', 'b')['bm-security-headers'];
  const headers = ['X-Content-Type-Options:nosniff', 'Cross-Origin-Resource-Policy:same-origin'];
  assert.equal(plugin, 'response-transformer');
  assert.deepEqual(config, { replace: { headers }, add: { headers } });
});

test('only the web and the photos have the higher rate limit, and no route is without one', () => {
  const { services } = declarativeConfig({
    upstreams: Object.fromEntries(ROUTES.map(({ service }) => [service, 'http://x'])),
    issuer: 'i',
    publicKey: 'k',
    apiClientId: 'a',
    adminClientId: 'b',
  });
  const limits = services.flatMap(({ routes }) =>
    routes.map(({ name, plugins }) => [name, plugins.filter((plugin) => plugin.name === 'rate-limiting').map(({ config }) => config)]),
  );
  assert.equal(limits.length, ROUTES.length);
  // Numbered only from the second path of an Ingress: the other names are the ones of the cluster
  assert.deepEqual(
    limits.map(([name]) => name).sort(),
    [
      'auth-tenant-service',
      'auth-tenant-service-public',
      'catalog-service',
      'catalog-service-path-2',
      'catalog-service-public',
      'inventory-service',
      'order-command-service',
      'order-query-service',
      'payment-service',
      'tracking-service',
      'tracking-service-public',
      'web-public',
    ],
  );
  const files = ['web-public', 'catalog-service-public'];
  for (const [name, configs] of limits) {
    assert.deepEqual(configs, [{ second: files.includes(name) ? 1000 : 100, policy: 'local', limit_by: 'ip' }], name);
  }
});

test('the connect timeout of every service is the one of the cluster', () => {
  const chart = parse(readFileSync(new URL('values.yaml', CHART), 'utf8')).ingress.connectTimeoutMs;
  const { services } = declarativeConfig({
    upstreams: Object.fromEntries(ROUTES.map(({ service }) => [service, 'http://x'])),
    issuer: 'i',
    publicKey: 'k',
    apiClientId: 'a',
    adminClientId: 'b',
  });
  assert.equal(CONNECT_TIMEOUT_MS, chart);
  for (const { name, connect_timeout } of services) {
    const { ingress } = parse(readFileSync(new URL(`${name}.yaml`, VALUES), 'utf8'));
    assert.equal(connect_timeout, ingress.connectTimeoutMs ?? chart, name);
  }
  // The controller ignores an annotation with another name without a warning, and Kong would wait 60 s again
  assert.match(
    readFileSync(new URL('templates/service.yaml', CHART), 'utf8'),
    /^ {4}konghq\.com\/connect-timeout: \{\{ \.Values\.ingress\.connectTimeoutMs \| quote \}\}$/m,
  );
});

test('the CORS plugins are the ones of the chart', () => {
  const lists = [...readFileSync(CORS_TEMPLATE, 'utf8').matchAll(/^ {2}(methods|headers|exposed_headers): \[(.*)\]$/gm)];
  const chart = lists.map(([, name, items]) => [name, items.split(', ')]);
  const local = [false, true].flatMap((isPublic) => {
    const { methods, headers, exposed_headers } = corsConfig([], isPublic);
    return Object.entries({ methods, headers, exposed_headers });
  });
  assert.deepEqual(local, chart);
});

test('paths follow the translation of the Ingress Controller', () => {
  assert.deepEqual(kongPaths('/api/v1/config', 'Exact'), ['~/api/v1/config$']);
  assert.deepEqual(kongPaths('/api/v1/orders', 'Prefix'), ['~/api/v1/orders$', '/api/v1/orders/']);
  assert.deepEqual(kongPaths('/', 'Prefix'), ['/']);
});

test('a service without an upstream is an error', () => {
  assert.throws(
    () => declarativeConfig({ upstreams: {}, issuer: 'i', publicKey: 'k', apiClientId: 'a', adminClientId: 'b' }),
    /No upstream for order-command-service/,
  );
});

test('the settings of Kong come from the cluster values and none is optional', () => {
  assert.deepEqual(clusterKongEnv(), {
    KONG_ROUTER_FLAVOR: 'traditional',
    KONG_HEADERS: 'latency_tokens, X-Kong-Request-Id',
    KONG_UNTRUSTED_LUA_SANDBOX_REQUIRES: 'cjson.safe',
  });
  assert.throws(() => clusterKongEnv('env:\n  headers: "x"\n'), /env.router_flavor is not set/);
});

// A wrong port is easy to miss: the changes still show, but only when the cache expires
test('Strapi sends its change notices to the Service of catalog-service', () => {
  const service = readFileSync(new URL('templates/service.yaml', CHART), 'utf8');
  const [, port] = /- name: http\n\s+port: (\d+)/.exec(service);
  const { catalogServiceUrl } = parse(readFileSync(new URL('../helm/catalog-cms/values.yaml', import.meta.url), 'utf8'));
  const url = new URL(catalogServiceUrl);
  assert.deepEqual([url.hostname, url.port || '80'], ['catalog-service', port]);
});
