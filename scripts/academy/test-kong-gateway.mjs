// Local test of the Kong gateway configuration (ADR-014) with kong:3.9.5 in Docker, DB-less.
// No AWS involved: a throw-away RSA key pair plays the Cognito access-token key, a second one
// the ID-token key. The plugins come from infra/kong/gateway-plugins.mjs, so the Lua of the
// post-function is the same file the cluster loads (infra/kong/claims-to-headers.lua).
//
//   node scripts/academy/test-kong-gateway.mjs
//
// Two routes share /api/v1/orders as in the cluster (ADR-010): GET goes to order-query-service
// (route with methods: [GET], the Ingress annotation konghq.com/methods) and every other method to
// order-command-service. Each upstream is an echo server that answers with its own name.
//
// KONG_HEADERS comes from env.headers of the cluster values (infra/helm/values/academy/kong.yaml):
// Server and Via must be absent from every kind of response, and the latency headers present.
//
// Requires Docker. Uses host port 18000 (Kong proxy) and two ephemeral ports for the echo
// upstreams, reached from the container through host.docker.internal.
import { execFileSync } from 'node:child_process';
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONSUMER, pluginConfigs, RATE_LIMIT_PER_SECOND } from '../../infra/kong/gateway-plugins.mjs';

const KONG_VALUES = new URL('../../infra/helm/values/academy/kong.yaml', import.meta.url);
const KONG_IMAGE = 'kong:3.9.5';
const CONTAINER = `bm-kong-test-${process.pid}`;
const PROXY_PORT = 18000;
const PROXY = `http://localhost:${PROXY_PORT}`;
const ISSUER = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_LocalTest';
const API_CLIENT = 'localapiclient0000000000001';
const ADMIN_CLIENT = 'localadminclient000000000001';
const TENANT = '4c89b905-7152-43d5-b67d-faed95558432';
const CORS_ORIGIN = 'http://localhost:5173';
const BURST = RATE_LIMIT_PER_SECOND * 3;

const accessKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const idKey = generateKeyPairSync('rsa', { modulusLength: 2048 });

function b64url(value) {
  return Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
}

function sign(claims, key = accessKey.privateKey, kid = 'access-kid') {
  const unsigned = `${b64url({ alg: 'RS256', kid })}.${b64url(claims)}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key).toString('base64url');
  return `${unsigned}.${signature}`;
}

function accessClaims(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: randomUUID(),
    iss: ISSUER,
    token_use: 'access',
    client_id: API_CLIENT,
    scope: 'aws.cognito.signin.user.admin',
    'cognito:groups': ['CUSTOMER'],
    tenant_id: TENANT,
    iat: now,
    exp: now + 600,
    ...overrides,
  };
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

// env.headers of the chart values, or undefined when it is not set. In that case KONG_HEADERS is not
// passed either and Kong uses its default, as it would in the cluster.
function clusterHeaders() {
  return /^ {2}headers: "([^"]*)"\r?$/m.exec(readFileSync(KONG_VALUES, 'utf8'))?.[1];
}

// ZAP rule 10036. The echo upstreams send neither header, so any value comes from the gateway.
function checkNoServerHeaders(name, status, response) {
  const server = response?.headers.get('server') ?? null;
  const via = response?.headers.get('via') ?? null;
  check(
    `${name}: no Server or Via`,
    response?.status === status && server === null && via === null,
    `status ${response?.status}, Server: ${server ?? 'absent'}, Via: ${via ?? 'absent'}`,
  );
}

async function call(token, headers = {}) {
  const response = await fetch(`${PROXY}/api/v1/orders/${randomUUID()}/acceptance`, {
    method: 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: response.headers };
}

function startEcho(service) {
  return new Promise((resolve) => {
    const server = createServer((request, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ service, method: request.method, headers: request.headers }));
    });
    server.listen(0, '0.0.0.0', () => resolve(server));
  });
}

function declarativeConfig(commandPort, queryPort) {
  const plugins = Object.values(pluginConfigs(API_CLIENT, ADMIN_CLIENT)).map(({ plugin, config }) => ({
    name: plugin,
    config,
  }));
  const routePlugins = [
    ...plugins,
    { name: 'cors', config: { origins: [CORS_ORIGIN], credentials: false, max_age: 600 } },
  ];
  return {
    _format_version: '3.0',
    services: [
      {
        name: 'order-command-service',
        url: `http://host.docker.internal:${commandPort}`,
        routes: [{ name: 'orders', paths: ['/api/v1/orders'], strip_path: false, plugins: routePlugins }],
      },
      {
        name: 'order-query-service',
        url: `http://host.docker.internal:${queryPort}`,
        routes: [
          { name: 'orders-read', paths: ['/api/v1/orders'], methods: ['GET'], strip_path: false, plugins: routePlugins },
        ],
      },
    ],
    consumers: [
      {
        username: CONSUMER,
        jwt_secrets: [
          {
            key: ISSUER,
            algorithm: 'RS256',
            rsa_public_key: accessKey.publicKey.export({ type: 'spki', format: 'pem' }),
          },
        ],
      },
    ],
  };
}

async function waitForKong() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`${PROXY}/`);
      if (response.status === 404) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Kong did not start: ${execFileSync('docker', ['logs', CONTAINER], { encoding: 'utf8' })}`);
}

async function run() {
  const kongHeaders = clusterHeaders();
  console.log(`KONG_HEADERS: ${kongHeaders ?? '(not set in kong.yaml, Kong default)'}`);
  const echo = await startEcho('order-command-service');
  const queryEcho = await startEcho('order-query-service');
  const dir = mkdtempSync(join(tmpdir(), 'bm-kong-'));
  writeFileSync(
    join(dir, 'kong.json'),
    JSON.stringify(declarativeConfig(echo.address().port, queryEcho.address().port), null, 2),
  );
  try {
    execFileSync('docker', [
      'run', '-d', '--name', CONTAINER, '-p', `${PROXY_PORT}:8000`,
      '--add-host', 'host.docker.internal:host-gateway',
      '-v', `${dir}:/kong:ro`,
      '-e', 'KONG_DATABASE=off',
      '-e', 'KONG_DECLARATIVE_CONFIG=/kong/kong.json',
      '-e', 'KONG_UNTRUSTED_LUA_SANDBOX_REQUIRES=cjson.safe',
      '-e', 'KONG_PROXY_ERROR_LOG=/dev/stderr',
      ...(kongHeaders === undefined ? [] : ['-e', `KONG_HEADERS=${kongHeaders}`]),
      KONG_IMAGE,
    ], { stdio: 'ignore' });
    await waitForKong();

    const sub = randomUUID();
    const valid = await call(sign(accessClaims({ sub })), {
      'X-Tenant-Id': 'spoofed-tenant',
      'X-User-Id': 'spoofed-user',
      'X-User-Groups': 'GLOBAL_ADMIN',
      'X-User-Scope': 'spoofed',
    });
    const seen = valid.body?.headers ?? {};
    check('valid access token -> 200', valid.status === 200, `status ${valid.status}`);
    check('X-Tenant-Id comes from the claim', seen['x-tenant-id'] === TENANT, seen['x-tenant-id']);
    check('X-User-Id comes from sub', seen['x-user-id'] === sub, seen['x-user-id']);
    check('X-User-Groups comes from cognito:groups', seen['x-user-groups'] === 'CUSTOMER', seen['x-user-groups']);
    check('X-User-Scope comes from scope', seen['x-user-scope'] === 'aws.cognito.signin.user.admin');
    check('POST /api/v1/orders/... -> order-command-service', valid.body?.service === 'order-command-service', valid.body?.service);
    checkNoServerHeaders('proxied POST 200', 200, valid);
    for (const header of ['x-kong-proxy-latency', 'x-kong-upstream-latency']) {
      const value = valid.headers.get(header);
      check(`proxied POST 200: ${header} is kept`, /^\d+$/.test(value ?? ''), value ?? 'absent');
    }
    check('proxied POST 200: x-kong-request-id is kept', Boolean(valid.headers.get('x-kong-request-id')));

    const reader = sign(accessClaims({ sub }));
    for (const path of [`/api/v1/orders/${randomUUID()}`, '/api/v1/orders?status=ASSIGNED']) {
      const read = await fetch(`${PROXY}${path}`, { headers: { Authorization: `Bearer ${reader}` } });
      const body = await read.json().catch(() => undefined);
      checkNoServerHeaders(`proxied GET ${path.replace(/[0-9a-f-]{36}/, '{id}')} 200`, 200, read);
      check(`GET ${path.replace(/[0-9a-f-]{36}/, '{id}')} -> order-query-service`, read.status === 200 && body?.service === 'order-query-service', `status ${read.status}, ${body?.service}`);
      check(`GET ${path.replace(/[0-9a-f-]{36}/, '{id}')} carries the identity headers`, body?.headers?.['x-user-id'] === sub && body?.headers?.['x-tenant-id'] === TENANT);
    }
    const anonymousRead = await fetch(`${PROXY}/api/v1/orders/${randomUUID()}`);
    check('GET without token -> 401', anonymousRead.status === 401);
    checkNoServerHeaders('401', 401, anonymousRead);
    checkNoServerHeaders('404 without a route', 404, await fetch(`${PROXY}/no-such-route`));
    const create = await fetch(`${PROXY}/api/v1/orders`, { method: 'POST', headers: { Authorization: `Bearer ${reader}` } });
    check('POST /api/v1/orders -> order-command-service', (await create.json())?.service === 'order-command-service');

    const multi = await call(sign(accessClaims({ 'cognito:groups': ['TENANT_OWNER', 'TENANT_STAFF'] })));
    check('several groups are comma separated', multi.body?.headers?.['x-user-groups'] === 'TENANT_OWNER,TENANT_STAFF');

    const admin = await call(sign(accessClaims({ client_id: ADMIN_CLIENT, tenant_id: undefined, 'cognito:groups': ['GLOBAL_ADMIN'] })), {
      'X-Tenant-Id': 'spoofed-tenant',
    });
    check('bm-admin token -> 200', admin.status === 200, `status ${admin.status}`);
    check('no tenant claim -> spoofed X-Tenant-Id removed', admin.body?.headers?.['x-tenant-id'] === undefined);

    check('no token -> 401', (await call(undefined)).status === 401);
    const idToken = sign({ ...accessClaims(), token_use: 'id', aud: API_CLIENT, client_id: undefined }, idKey.privateKey, 'id-kid');
    check('ID token (ID-token key) -> 401', (await call(idToken)).status === 401);
    const idUse = await call(sign(accessClaims({ token_use: 'id' })));
    check('token_use id with the access key -> 401', idUse.status === 401, JSON.stringify(idUse.body));
    const foreign = await call(sign(accessClaims({ client_id: 'someotherclient' })));
    check('unknown client_id -> 401', foreign.status === 401, JSON.stringify(foreign.body));
    const expired = await call(sign(accessClaims({ exp: Math.floor(Date.now() / 1000) - 60 })));
    check('expired token -> 401', expired.status === 401);
    const otherIssuer = await call(sign(accessClaims({ iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Other' })));
    check('unknown issuer -> 401', otherIssuer.status === 401);
    const query = await fetch(`${PROXY}/api/v1/orders/x/acceptance?jwt=${sign(accessClaims())}`, { method: 'POST' });
    check('token in the query string is ignored -> 401', query.status === 401);

    const preflight = await fetch(`${PROXY}/api/v1/orders`, {
      method: 'OPTIONS',
      headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
    });
    check('CORS preflight from the dev origin', preflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${preflight.status}`);
    checkNoServerHeaders('CORS preflight', 200, preflight);
    const readPreflight = await fetch(`${PROXY}/api/v1/orders/${randomUUID()}`, {
      method: 'OPTIONS',
      headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    check('CORS preflight of a GET', readPreflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${readPreflight.status}`);

    await new Promise((r) => setTimeout(r, 1100));
    const token = sign(accessClaims({ 'cognito:groups': ['TENANT_OWNER'] }));
    const burst = await Promise.all(Array.from({ length: BURST }, () => call(token)));
    const limited = burst.filter((r) => r.status === 429).length;
    check(`burst of ${BURST} requests -> 429 above ${RATE_LIMIT_PER_SECOND}/s`, limited > 0, `${limited} x 429`);
    checkNoServerHeaders('429', 429, burst.find((r) => r.status === 429));
  } finally {
    try {
      const logs = execFileSync('docker', ['logs', CONTAINER], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      if (results.some((r) => !r.ok)) console.log(logs.split('\n').filter((l) => /error|lua/i.test(l)).slice(-20).join('\n'));
    } catch {
      // container may not exist
    }
    execFileSync('docker', ['rm', '-f', CONTAINER], { stdio: 'ignore' });
    echo.close();
    queryEcho.close();
    rmSync(dir, { recursive: true, force: true });
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed === 0 ? 0 : 1);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
