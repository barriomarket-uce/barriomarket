// Local test of the Kong gateway configuration (ADR-014) with kong:3.9.5 in Docker, DB-less.
// No AWS involved: a throw-away RSA key pair plays the Cognito access-token key, a second one
// the ID-token key. The routes come from infra/kong/declarative-config.mjs, which a unit test compares with
// the Helm values, and the plugins from infra/kong/gateway-plugins.mjs, so the Lua of the post-function is
// the same file the cluster loads (infra/kong/claims-to-headers.lua).
//
//   node scripts/academy/test-kong-gateway.mjs
//
// The web app takes "/" (BM-41): what no API route covers. Kong prefers the route with more conditions, so
// the checks ask every API route for each kind of request and require its own service, never the web.
//
// Two routes share /api/v1/orders as in the cluster (ADR-010): GET goes to order-query-service
// (route with methods: [GET], the Ingress annotation konghq.com/methods) and every other method to
// order-command-service. Each upstream is an echo server that answers with its own name.
//
// tracking-service (BM-46) has a protected route for the ticket and the route of an order (BM-47), and a public one for the WebSocket. The
// upgrade is real, against an upstream that speaks just enough of the protocol: a ping every
// WS_PING_MS keeps the connection open past the idle timeout of Kong, and without pings Kong cuts it.
// The routes of that check have a short timeout, so it takes seconds instead of the default minute.
//
// The settings of Kong (router, headers and Lua sandbox) come from env of the cluster values
// (infra/helm/values/academy/kong.yaml):
// Server and Via must be absent from every kind of response, and the latency headers present.
//
// The API has its security headers in every kind of response, once. The upstream of auth-tenant-service sends
// its own, and the one of the web only what nginx sends, which arrives unchanged.
//
// A pod that a drain removes stays for some seconds in the list of a Kong that is closing (BM-54). Two routes have
// two targets each: one that never answers and one that lives, and one that cuts the connection after reading the
// request and one that lives. A POST is only sent again when the connection was never opened.
//
// catalog-service (BM-56) has two protected paths and a public one for the photos, with the limit of the web. The
// address that receives the change notices of Strapi has no route: the web takes it, and answers 404.
//
// inventory-service (BM-60, BM-63) has the stock of the merchant and what is left for a customer: its gRPC has no route.
//
// payment-service (BM-61) has only the payment of an order and its reading.
//
// Requires Docker. Uses host port 18000 (Kong proxy) and one ephemeral port per echo
// upstream, reached from the container through host.docker.internal.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clusterKongEnv } from '../../infra/kong/cluster-env.mjs';
import { CONNECT_TIMEOUT_MS, declarativeConfig, DEV_ORIGINS } from '../../infra/kong/declarative-config.mjs';
import { IDENTITY_HEADERS, PLUGIN_NAMES, RATE_LIMIT_PER_SECOND, SECURITY_HEADERS, WEB_RATE_LIMIT_PER_SECOND } from '../../infra/kong/gateway-plugins.mjs';

const KONG_IMAGE = 'kong:3.9.5';
const CONTAINER = `bm-kong-test-${process.pid}`;
const PROXY_PORT = 18000;
const PROXY = `http://localhost:${PROXY_PORT}`;
const ISSUER = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_LocalTest';
const API_CLIENT = 'localapiclient0000000000001';
const ADMIN_CLIENT = 'localadminclient000000000001';
const TENANT = '4c89b905-7152-43d5-b67d-faed95558432';
const [CORS_ORIGIN] = DEV_ORIGINS;
const WS_SUBPROTOCOL = 'bm.tracking.v1';
const IDLE_TIMEOUT_MS = 1500; // of the short routes; in the cluster it is the Kong default, 60 s
const WS_PING_MS = 500; // the service pings every 20 s: the same 1 to 3
const IDLE_PERIODS = 4;
const WEB_BURST = 25 * 21; // people behind one IP, by files of the largest page with an empty cache
// What the upstreams send by themselves
const WEB_HEADERS = { 'X-Content-Type-Options': 'nosniff' }; // apps/web/nginx/nginx.conf
const OWN_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin' };
const POST_ATTEMPTS = 40; // at most, until one goes first to the target that fails
const LIMIT_DEADLINE_MS = 30_000; // to receive a 429, however slow this computer is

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

// The exact value of each header: one that is sent twice reads "nosniff, nosniff".
function checkSecurityHeaders(name, status, response, expected = SECURITY_HEADERS) {
  const seen = Object.keys(SECURITY_HEADERS).map((header) => [header, response?.headers.get(header) ?? undefined]);
  check(
    `${name}: ${expected === SECURITY_HEADERS ? 'security headers, once' : 'headers unchanged'}`,
    response?.status === status && seen.every(([header, value]) => value === expected[header]),
    `status ${response?.status}, ${seen.map(([header, value]) => `${header}: ${value ?? 'absent'}`).join(', ')}`,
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

/** Name of the service that receives a request, or the status when Kong answers by itself. */
async function serviceOf(method, path, token) {
  const response = await fetch(`${PROXY}${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return (await response.json().catch(() => ({}))).service ?? response.status;
}

// GET /api/v1/config (BM-41): read before the sign-in, also from the development servers.
async function checkPublicConfig(spoofed) {
  const url = `${PROXY}/api/v1/config`;
  const config = await fetch(url, { headers: spoofed });
  const body = await config.json();
  check('public configuration without token -> 200 from auth-tenant-service', config.status === 200 && body.service === 'auth-tenant-service', `status ${config.status}, ${body.service}`);
  check('public configuration: the identity headers of the client are removed', IDENTITY_HEADERS.every((name) => body.headers[name.toLowerCase()] === undefined));
  checkNoServerHeaders('public configuration', 200, config);
  // Its upstream sends them too, one with another value
  checkSecurityHeaders('public configuration', 200, config);
  for (const origin of DEV_ORIGINS) {
    const cors = await fetch(url, { headers: { Origin: origin } });
    check(`public configuration from ${origin}`, cors.status === 200 && cors.headers.get('access-control-allow-origin') === origin);
  }
  const foreign = await fetch(url, { headers: { Origin: 'https://any-site.example' } });
  check('public configuration from another origin is not allowed', foreign.headers.get('access-control-allow-origin') !== 'https://any-site.example' && foreign.headers.get('access-control-allow-origin') !== '*');
  const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'GET' } });
  check('CORS preflight of the public configuration', preflight.status === 200 && preflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${preflight.status}`);
  checkSecurityHeaders('CORS preflight of the public configuration', 200, preflight);
}

async function checkCatalog(token, spoofed) {
  const photo = await fetch(`${PROXY}/api/v1/catalog/photos/bread.webp?v=1`, { headers: spoofed });
  const body = await photo.json();
  check('photo without token -> 200 from catalog-service', photo.status === 200 && body.service === 'catalog-service', `status ${photo.status}, ${body.service}`);
  check('photo: the identity headers of the client are removed', IDENTITY_HEADERS.every((name) => body.headers[name.toLowerCase()] === undefined));
  checkNoServerHeaders('photo', 200, photo);
  checkSecurityHeaders('photo', 200, photo);
  for (const path of ['/api/v1/stores', '/api/v1/products/SKU-1']) {
    const preflight = await fetch(`${PROXY}${path}`, {
      method: 'OPTIONS',
      headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    check(`CORS preflight of ${path}`, preflight.status === 200 && preflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${preflight.status}`);
  }
  // Neither the change notices nor Strapi nor another method of the photos
  for (const [method, path] of [
    ['POST', '/internal/catalog/changes'],
    ['POST', '/api/v1/catalog/photos/bread.webp'],
    ['GET', '/api/v1/catalog/changes'],
    ['GET', '/admin'],
    ['GET', '/uploads/bread.webp'],
    ['GET', '/api/stores'],
    ['GET', '/metrics'],
  ]) {
    const service = await serviceOf(method, path, token);
    check(`${method} ${path} does not reach the catalog`, service === 'web', String(service));
  }
}

async function checkInventory(token) {
  const stock = '/api/v1/inventory/SKU-1';
  const preflight = await fetch(`${PROXY}${stock}`, {
    method: 'OPTIONS',
    headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization,content-type' },
  });
  check(`CORS preflight of ${stock}`, preflight.status === 200 && preflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${preflight.status}`);
  for (const [method, path] of [
    ['DELETE', stock],
    ['DELETE', `${stock}/sold-out`],
    ['POST', '/api/v1/inventory'],
    ['POST', '/barriomarket.inventory.v1.InventoryService/ReserveStock'],
  ]) {
    const service = await serviceOf(method, path, token);
    check(`${method} ${path} does not reach the inventory`, service === 'web', String(service));
  }
}

async function checkPayments(token) {
  const payments = '/api/v1/payments';
  const preflight = await fetch(`${PROXY}${payments}`, {
    method: 'OPTIONS',
    headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
  });
  check(`CORS preflight of ${payments}`, preflight.status === 200 && preflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${preflight.status}`);
  for (const [method, path] of [
    ['DELETE', `${payments}/${randomUUID()}`],
    ['PUT', `${payments}/${randomUUID()}`],
    ['GET', '/actuator/prometheus'],
  ]) {
    const service = await serviceOf(method, path, token);
    check(`${method} ${path.replace(/[0-9a-f-]{36}/, '{id}')} does not reach the payments`, service === 'web', String(service));
  }
}

async function checkWebRoute(token, spoofed) {
  const order = `/api/v1/orders/${randomUUID()}`;
  const tracking = `/api/v1/tracking/orders/${randomUUID()}`;
  const tenant = `/api/v1/tenants/${TENANT}`;
  for (const [method, path, service] of [
    ['GET', '/api/v1/orders', 'order-query-service'],
    ['GET', order, 'order-query-service'],
    ['POST', '/api/v1/orders', 'order-command-service'],
    ['POST', `${order}/cancellation`, 'order-command-service'],
    // The one that "/" with methods: [GET] would take
    ['GET', tenant, 'auth-tenant-service'],
    ['POST', '/api/v1/tenants', 'auth-tenant-service'],
    ['PUT', `${tenant}/plan`, 'auth-tenant-service'],
    ['GET', `${tracking}/track`, 'tracking-service'],
    ['POST', `${tracking}/tickets`, 'tracking-service'],
    ['GET', '/api/v1/stores', 'catalog-service'],
    ['GET', '/api/v1/stores/la-espiga/menu', 'catalog-service'],
    ['GET', '/api/v1/products/SKU-PAN-YUCA', 'catalog-service'],
    ['GET', '/api/v1/inventory', 'inventory-service'],
    ['PUT', '/api/v1/inventory/SKU-PAN-YUCA', 'inventory-service'],
    ['PUT', '/api/v1/inventory/SKU-PAN-YUCA/sold-out', 'inventory-service'],
    ['GET', `/api/v1/inventory/stores/${TENANT}/availability`, 'inventory-service'],
    ['POST', '/api/v1/payments', 'payment-service'],
    ['GET', `/api/v1/payments/${randomUUID()}`, 'payment-service'],
  ]) {
    const name = `${method} ${path.replace(/[0-9a-f-]{36}/, '{id}')}`;
    const [anonymous, served] = [await serviceOf(method, path), await serviceOf(method, path, token)];
    check(`"/" does not take ${name}`, anonymous === 401 && served === service, `without token: ${anonymous}, with token: ${served}`);
  }
  for (const path of ['/', '/login', '/comercio', '/_next/static/chunks/app.js', '/api/v2/anything', '/api/v1/configuration']) {
    const service = await serviceOf('GET', path);
    check(`GET ${path} -> web, without token`, service === 'web', String(service));
  }
  const login = await fetch(`${PROXY}/login`, { headers: spoofed });
  checkSecurityHeaders('web page', 200, login, WEB_HEADERS);
  const page = await login.json();
  check('web: the identity headers of the client are removed', IDENTITY_HEADERS.every((name) => page.headers[name.toLowerCase()] === undefined));
  check('web: Kong keeps the host of the browser', page.headers.host === `localhost:${PROXY_PORT}`, page.headers.host);
}

// Status and headers of a request, over connections that are used again: opening one for each request would
// measure this computer and not the limit.
function quick(agent, path, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const request = httpRequest(`${PROXY}${path}`, { agent, headers, method }, (response) => {
      response.resume();
      response.on('end', () => resolve({ status: response.statusCode, headers: new Headers(response.headers) }));
    });
    request.on('error', reject);
    request.end();
  });
}

// Sends without a pause until Kong answers 429. The count starts again every second, so a fixed number of
// requests could fall in several seconds on a slow computer and never reach the limit.
async function untilLimited(send) {
  const deadline = Date.now() + LIMIT_DEADLINE_MS;
  let sent = 0;
  let limited;
  const sender = async () => {
    while (!limited && Date.now() < deadline) {
      sent += 1;
      const response = await send();
      if (response.status === 429) limited ??= response;
    }
  };
  await Promise.all(Array.from({ length: 100 }, sender));
  return { limited, sent };
}

// The web has its own limit (BM-48): with the one of the API, a few people behind one IP got pages without scripts.
async function checkRateLimits(token) {
  const agent = new Agent({ keepAlive: true, maxSockets: 100 });
  const headers = { Authorization: `Bearer ${token}` };
  const order = `/api/v1/orders/${randomUUID()}`;
  try {
    for (const [name, limit, method, path] of [
      ['web page', WEB_RATE_LIMIT_PER_SECOND, 'GET', '/login'],
      ['file of the web', WEB_RATE_LIMIT_PER_SECOND, 'GET', '/_next/static/chunks/app.js'],
      ['GET order', RATE_LIMIT_PER_SECOND, 'GET', order],
      ['POST order', RATE_LIMIT_PER_SECOND, 'POST', `${order}/acceptance`],
      ['tenant', RATE_LIMIT_PER_SECOND, 'GET', `/api/v1/tenants/${TENANT}`],
      ['tracking', RATE_LIMIT_PER_SECOND, 'GET', `/api/v1/tracking/orders/${randomUUID()}/track`],
      ['public configuration', RATE_LIMIT_PER_SECOND, 'GET', '/api/v1/config'],
      ['menu', RATE_LIMIT_PER_SECOND, 'GET', '/api/v1/stores/la-espiga/menu'],
      ['product', RATE_LIMIT_PER_SECOND, 'GET', '/api/v1/products/SKU-1'],
      ['inventory', RATE_LIMIT_PER_SECOND, 'GET', '/api/v1/inventory'],
      ['payment', RATE_LIMIT_PER_SECOND, 'GET', `/api/v1/payments/${randomUUID()}`],
      ['photo', WEB_RATE_LIMIT_PER_SECOND, 'GET', '/api/v1/catalog/photos/bread.webp'],
    ]) {
      const announced = (await quick(agent, path, headers, method)).headers.get('ratelimit-limit');
      check(`${name}: limit of ${limit}/s`, announced === String(limit), `RateLimit-Limit: ${announced}`);
    }

    // At most the burst falls in one second, and it is below the limit: the speed does not matter
    await new Promise((r) => setTimeout(r, 1100));
    const burst = await Promise.all(Array.from({ length: WEB_BURST }, () => quick(agent, '/_next/static/chunks/app.js')));
    const refused = burst.filter(({ status }) => status !== 200).length;
    check(`25 page loads at once (${WEB_BURST} requests) -> no 429`, refused === 0, `${refused} refused`);

    // The 429 of the web comes from Kong and not from nginx, so it has none
    for (const [name, limit, send, security] of [
      ['web', WEB_RATE_LIMIT_PER_SECOND, () => quick(agent, '/login'), {}],
      ['API', RATE_LIMIT_PER_SECOND, () => quick(agent, `${order}/acceptance`, headers, 'POST'), SECURITY_HEADERS],
    ]) {
      // What came before no longer counts
      await new Promise((r) => setTimeout(r, 1100));
      const { limited, sent } = await untilLimited(send);
      check(`${name}: above ${limit}/s -> 429`, limited !== undefined && sent > limit, limited ? `after ${sent} requests` : `none in ${LIMIT_DEADLINE_MS} ms, ${sent} requests`);
      checkNoServerHeaders(`429 of the ${name}`, 429, limited);
      checkSecurityHeaders(`429 of the ${name}`, 429, limited, security);
    }
  } finally {
    agent.destroy();
  }
}

function startEcho(service, ownHeaders = {}) {
  return new Promise((resolve) => {
    const server = createServer((request, response) => {
      response.setHeader('Content-Type', 'application/json');
      for (const [name, value] of Object.entries(ownHeaders)) response.setHeader(name, value);
      response.end(JSON.stringify({ service, method: request.method, url: request.url, headers: request.headers }));
    });
    server.listen(0, '0.0.0.0', () => resolve(server));
  });
}

// Remembers the path of every request that it receives. With cut, it closes the connection instead of answering.
async function startRecorder(cut = false) {
  const received = [];
  const server = createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      received.push(request.url);
      if (cut) request.socket.destroy();
      else response.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  return { server, received, port: server.address().port };
}

// An address of the network of the Kong container that no container has. Not one from outside: Docker Desktop may
// accept the connection by itself.
function unusedAddress() {
  const [{ IPAM, Containers }] = JSON.parse(execFileSync('docker', ['network', 'inspect', 'bridge'], { encoding: 'utf8' }));
  const { Subnet, Gateway } = IPAM.Config.find(({ Subnet: subnet }) => subnet.includes('.'));
  const [network, bits] = Subnet.split('/');
  const toNumber = (ip) => ip.split('.').reduce((value, part) => value * 256 + Number(part), 0);
  const used = new Set([Gateway, ...Object.values(Containers).map(({ IPv4Address }) => IPv4Address.split('/')[0])]);
  // From the end: Docker assigns from the beginning
  for (let value = toNumber(network) + 2 ** (32 - Number(bits)) - 2; value > toNumber(network); value -= 1) {
    const ip = [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join('.');
    if (!used.has(ip)) return ip;
  }
  throw new Error(`No unused address in ${Subnet}`);
}

async function checkRetries({ silentIp, live, cut, other }) {
  const post = async (path) => {
    const response = await fetch(`${PROXY}${path}`, { method: 'POST', body: '{"order":1}' });
    await response.text();
    return { path, status: response.status, latency: Number(response.headers.get('x-kong-proxy-latency')) };
  };
  const times = (list, path) => list.filter((url) => url === path).length;

  const silent = [];
  while (silent.length < POST_ATTEMPTS && !silent.some(({ latency }) => latency >= CONNECT_TIMEOUT_MS)) {
    silent.push(await post(`/retry/silent/${randomUUID()}`));
  }
  const slowest = Math.max(...silent.map(({ latency }) => latency));
  const { stdout, stderr } = spawnSync('docker', ['logs', CONTAINER], { encoding: 'utf8' });
  const timeouts = `${stdout}${stderr}`
    .split('\n')
    .filter((line) => /upstream timed out .* while connecting to upstream/.test(line) && line.includes(`http://${silentIp}:`));
  // Without this warning no request went to the target that does not answer, and the others would prove nothing
  check(`silent target: Kong logs "upstream timed out" while connecting to ${silentIp}`, timeouts.length > 0, `${timeouts.length} in ${silent.length} POST`);
  check(
    `silent target: the POST waits ${CONNECT_TIMEOUT_MS} ms and not the default 60 s`,
    slowest >= CONNECT_TIMEOUT_MS && slowest < 2000,
    `${slowest} ms in Kong`,
  );
  check(
    'silent target: the other one receives every POST once',
    silent.every(({ path, status }) => status === 200 && times(live.received, path) === 1),
    `${silent.length} POST, ${live.received.length} received`,
  );

  const broken = [];
  while (broken.length < POST_ATTEMPTS && cut.received.length === 0) broken.push(await post(`/retry/cut/${randomUUID()}`));
  const lost = broken.filter(({ path }) => times(cut.received, path) > 0);
  check(
    'target that cuts after reading the POST: it is not sent again',
    lost.length > 0 && lost.every(({ path, status }) => status === 502 && times(cut.received, path) === 1 && times(other.received, path) === 0),
    `status ${lost.map(({ status }) => status).join(', ') || 'none went to it'}`,
  );
}

// Upstream of tracking-service. The first message of a WebSocket is what the service would see of the
// handshake; the path /quiet never pings.
async function startTrackingEcho() {
  const server = await startEcho('tracking-service');
  server.on('upgrade', (request, socket) => {
    const accept = createHash('sha1')
      .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${WS_SUBPROTOCOL}\r\n\r\n`,
    );
    const text = Buffer.from(JSON.stringify({ service: 'tracking-service', url: request.url, headers: request.headers }));
    const header = Buffer.from([0x81, 126, 0, 0]);
    header.writeUInt16BE(text.length, 2);
    socket.write(Buffer.concat([header, text]));
    const ping = request.url.includes('/quiet') ? undefined : setInterval(() => socket.write(Buffer.from([0x89, 0])), WS_PING_MS);
    socket.on('error', () => {});
    socket.on('close', () => clearInterval(ping));
    socket.resume();
  });
  return server;
}

// Handshake by hand: the WebSocket of Node cannot send extra headers. Resolves with the status, the
// headers of the answer and the first message.
function upgrade(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(`${PROXY}${path}`, {
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        ...headers,
      },
      timeout: 5000,
    });
    request.on('timeout', () => request.destroy(new Error('upgrade timed out')));
    request.on('error', reject);
    request.on('response', (response) => {
      response.resume();
      resolve({ status: response.statusCode, headers: new Headers(response.headers) });
    });
    request.on('upgrade', (response, socket, head) => {
      let data = head;
      const read = () => {
        if (data.length < 4 || data.length < 4 + data.readUInt16BE(2)) return;
        socket.destroy();
        const message = JSON.parse(data.subarray(4, 4 + data.readUInt16BE(2)).toString());
        resolve({ status: response.statusCode, headers: new Headers(response.headers), message });
      };
      socket.on('error', reject);
      socket.on('data', (chunk) => {
        data = Buffer.concat([data, chunk]);
        read();
      });
      read();
    });
    request.end();
  });
}

// Milliseconds that Kong keeps a WebSocket open, or undefined when it is still open after limitMs. The
// client answers the pings by itself, as a browser does.
function timeOpen(path, limitMs) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${PROXY.replace('http', 'ws')}${path}`, [WS_SUBPROTOCOL]);
    let opened;
    let timer;
    socket.onopen = () => {
      opened = Date.now();
      timer = setTimeout(() => {
        socket.onclose = null;
        socket.close();
        resolve(undefined);
      }, limitMs);
    };
    socket.onclose = () => {
      clearTimeout(timer);
      if (opened === undefined) reject(new Error(`${path}: the WebSocket did not open`));
      else resolve(Date.now() - opened);
    };
    socket.onerror = () => {};
  });
}

// Two targets of a route of checkRetries
const retryService = (name) => ({
  name,
  url: `http://${name}.test`,
  connect_timeout: CONNECT_TIMEOUT_MS,
  routes: [{ name, paths: [`/retry/${name}`], strip_path: false }],
});
const retryUpstream = (name, targets) => ({ name: `${name}.test`, targets: targets.map((target) => ({ target })) });

// The routes of the cluster (infra/kong/declarative-config.mjs), one more with a short timeout and the two of
// checkRetries.
function gatewayConfig(ports, { silentIp, live, cut, other }) {
  const url = (service) => `http://host.docker.internal:${ports[service]}`;
  const config = declarativeConfig({
    upstreams: Object.fromEntries(Object.keys(ports).map((service) => [service, url(service)])),
    issuer: ISSUER,
    publicKey: accessKey.publicKey.export({ type: 'spki', format: 'pem' }),
    apiClientId: API_CLIENT,
    adminClientId: ADMIN_CLIENT,
    extraServices: (pluginsOf) => [
      retryService('silent'),
      retryService('cut'),
      {
        name: 'tracking-short-timeout',
        url: url('tracking-service'),
        read_timeout: IDLE_TIMEOUT_MS,
        write_timeout: IDLE_TIMEOUT_MS,
        routes: [
          {
            name: 'idle',
            paths: ['/idle'],
            methods: ['GET'],
            strip_path: false,
            plugins: pluginsOf([PLUGIN_NAMES.stripIdentity, PLUGIN_NAMES.rateLimit]),
          },
        ],
      },
    ],
  });
  const host = ({ port }) => `host.docker.internal:${port}`;
  return {
    ...config,
    upstreams: [retryUpstream('silent', [`${silentIp}:8080`, host(live)]), retryUpstream('cut', [host(cut), host(other)])],
  };
}

async function waitForKong() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`${PROXY}/`);
      if (response.status === 200) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Kong did not start: ${execFileSync('docker', ['logs', CONTAINER], { encoding: 'utf8' })}`);
}

async function run() {
  const kongEnv = Object.entries(clusterKongEnv()).map(([name, value]) => `${name}=${value}`);
  console.log(kongEnv.join('\n'));
  const echo = await startEcho('order-command-service');
  const queryEcho = await startEcho('order-query-service');
  const tenantEcho = await startEcho('auth-tenant-service', OWN_HEADERS);
  const webEcho = await startEcho('web', WEB_HEADERS);
  const trackingEcho = await startTrackingEcho();
  const catalogEcho = await startEcho('catalog-service');
  const inventoryEcho = await startEcho('inventory-service');
  const paymentEcho = await startEcho('payment-service');
  const ports = {
    'order-command-service': echo.address().port,
    'order-query-service': queryEcho.address().port,
    'auth-tenant-service': tenantEcho.address().port,
    'tracking-service': trackingEcho.address().port,
    'catalog-service': catalogEcho.address().port,
    'inventory-service': inventoryEcho.address().port,
    'payment-service': paymentEcho.address().port,
    web: webEcho.address().port,
  };
  const retries = { silentIp: unusedAddress(), live: await startRecorder(), cut: await startRecorder(true), other: await startRecorder() };
  const dir = mkdtempSync(join(tmpdir(), 'bm-kong-'));
  writeFileSync(join(dir, 'kong.json'), JSON.stringify(gatewayConfig(ports, retries), null, 2));
  try {
    execFileSync('docker', [
      'run', '-d', '--name', CONTAINER, '-p', `${PROXY_PORT}:8000`,
      '--add-host', 'host.docker.internal:host-gateway',
      '-v', `${dir}:/kong:ro`,
      '-e', 'KONG_DATABASE=off',
      '-e', 'KONG_DECLARATIVE_CONFIG=/kong/kong.json',
      '-e', 'KONG_PROXY_ERROR_LOG=/dev/stderr',
      ...kongEnv.flatMap((setting) => ['-e', setting]),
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
    checkSecurityHeaders('proxied POST 200', 200, valid);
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
      checkSecurityHeaders(`proxied GET ${path.replace(/[0-9a-f-]{36}/, '{id}')} 200`, 200, read);
      check(`GET ${path.replace(/[0-9a-f-]{36}/, '{id}')} -> order-query-service`, read.status === 200 && body?.service === 'order-query-service', `status ${read.status}, ${body?.service}`);
      check(`GET ${path.replace(/[0-9a-f-]{36}/, '{id}')} carries the identity headers`, body?.headers?.['x-user-id'] === sub && body?.headers?.['x-tenant-id'] === TENANT);
    }
    const anonymousRead = await fetch(`${PROXY}/api/v1/orders/${randomUUID()}`);
    check('GET without token -> 401', anonymousRead.status === 401);
    checkNoServerHeaders('401', 401, anonymousRead);
    checkSecurityHeaders('401 of bm-jwt', 401, anonymousRead);
    const ownTenant = await fetch(`${PROXY}/api/v1/tenants/${TENANT}`, { headers: { Authorization: `Bearer ${reader}` } });
    checkSecurityHeaders('service that already sends them', 200, ownTenant);
    const unknown = await fetch(`${PROXY}/no-such-route`);
    checkNoServerHeaders('path without an API route', 200, unknown);
    check('path without an API route -> web', (await unknown.json()).service === 'web');
    const create = await fetch(`${PROXY}/api/v1/orders`, { method: 'POST', headers: { Authorization: `Bearer ${reader}` } });
    check('POST /api/v1/orders -> order-command-service', (await create.json())?.service === 'order-command-service');

    const multi = await call(sign(accessClaims({ 'cognito:groups': ['TENANT_OWNER', 'TENANT_STAFF'] })));
    check('several groups are comma separated', multi.body?.headers?.['x-user-groups'] === 'TENANT_OWNER,TENANT_STAFF');

    const admin = await call(sign(accessClaims({ client_id: ADMIN_CLIENT, tenant_id: undefined, 'cognito:groups': ['GLOBAL_ADMIN'] })), {
      'X-Tenant-Id': 'spoofed-tenant',
    });
    check('bm-admin token -> 200', admin.status === 200, `status ${admin.status}`);
    check('no tenant claim -> spoofed X-Tenant-Id removed', admin.body?.headers?.['x-tenant-id'] === undefined);

    // A customer belongs to no tenant (BM-57), and cannot give themselves one
    const customer = sign(accessClaims({ sub, tenant_id: undefined }));
    for (const [method, path] of [['POST', '/api/v1/orders'], ['GET', '/api/v1/orders'], ['POST', `/api/v1/tracking/orders/${randomUUID()}/tickets`]]) {
      const response = await fetch(`${PROXY}${path}`, { method, headers: { Authorization: `Bearer ${customer}`, 'X-Tenant-Id': TENANT } });
      const sent = (await response.json().catch(() => undefined))?.headers ?? {};
      check(`customer without tenant, ${method} ${path.replace(/[0-9a-f-]{36}/, '{id}')}: X-Tenant-Id removed`,
        response.status === 200 && sent['x-user-id'] === sub && sent['x-user-groups'] === 'CUSTOMER' && sent['x-tenant-id'] === undefined,
        `status ${response.status}, ${sent['x-tenant-id']}`);
    }

    check('no token -> 401', (await call(undefined)).status === 401);
    const idToken = sign({ ...accessClaims(), token_use: 'id', aud: API_CLIENT, client_id: undefined }, idKey.privateKey, 'id-kid');
    check('ID token (ID-token key) -> 401', (await call(idToken)).status === 401);
    const idUse = await call(sign(accessClaims({ token_use: 'id' })));
    check('token_use id with the access key -> 401', idUse.status === 401, JSON.stringify(idUse.body));
    checkSecurityHeaders('401 of bm-claims', 401, idUse);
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
      headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key' },
    });
    check('CORS preflight from the dev origin', preflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${preflight.status}`);
    check('CORS allows the key of a new order', /idempotency-key/i.test(preflight.headers.get('access-control-allow-headers') ?? ''));
    checkNoServerHeaders('CORS preflight', 200, preflight);
    checkSecurityHeaders('CORS preflight', 200, preflight);
    const readPreflight = await fetch(`${PROXY}/api/v1/orders/${randomUUID()}`, {
      method: 'OPTIONS',
      headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    check('CORS preflight of a GET', readPreflight.headers.get('access-control-allow-origin') === CORS_ORIGIN, `status ${readPreflight.status}`);

    const ticketUrl = `${PROXY}/api/v1/tracking/orders/${randomUUID()}/tickets`;
    const anonymousTicket = await fetch(ticketUrl, { method: 'POST' });
    check('tracking ticket without token -> 401', anonymousTicket.status === 401, `status ${anonymousTicket.status}`);
    const ticket = await fetch(ticketUrl, { method: 'POST', headers: { Authorization: `Bearer ${reader}`, 'X-User-Id': 'spoofed' } });
    const ticketBody = await ticket.json();
    check('tracking ticket with token -> tracking-service with the identity', ticketBody.service === 'tracking-service' && ticketBody.headers['x-user-id'] === sub);

    const ticketPreflight = await fetch(ticketUrl, {
      method: 'OPTIONS',
      headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' },
    });
    check(
      'CORS preflight of the tracking ticket',
      ticketPreflight.status === 200 && ticketPreflight.headers.get('access-control-allow-origin') === CORS_ORIGIN,
      `status ${ticketPreflight.status}`,
    );
    const trackPath = `/api/v1/tracking/orders/${randomUUID()}/track?after=5&limit=10`;
    const anonymousTrack = await fetch(`${PROXY}${trackPath}`);
    check('route of an order without token -> 401', anonymousTrack.status === 401, `status ${anonymousTrack.status}`);
    const track = await fetch(`${PROXY}${trackPath}`, { headers: { Authorization: `Bearer ${reader}`, 'X-User-Id': 'spoofed' } });
    const trackBody = await track.json();
    check(
      'route of an order with token -> tracking-service with the identity',
      trackBody.service === 'tracking-service' && trackBody.headers['x-user-id'] === sub && trackBody.headers['x-tenant-id'] === TENANT,
      trackBody.service,
    );
    check('route of an order: the path and the query arrive unchanged', trackBody.url === trackPath, trackBody.url);
    const trackPreflight = await fetch(`${PROXY}${trackPath}`, {
      method: 'OPTIONS',
      headers: { Origin: CORS_ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    check(
      'CORS preflight of the route of an order',
      trackPreflight.status === 200 &&
        trackPreflight.headers.get('access-control-allow-origin') === CORS_ORIGIN &&
        /\bGET\b/.test(trackPreflight.headers.get('access-control-allow-methods') ?? ''),
      `status ${trackPreflight.status}`,
    );

    const plainOptions = await fetch(ticketUrl, { method: 'OPTIONS' });
    check('OPTIONS of the ticket that is not a preflight, without token -> 401', plainOptions.status === 401, `status ${plainOptions.status}`);

    const spoofed = Object.fromEntries(IDENTITY_HEADERS.map((name) => [name, 'spoofed']));
    const ws = await upgrade('/ws/v1/tracking', {
      ...spoofed,
      Origin: 'https://any-site.example',
      'Sec-WebSocket-Protocol': `${WS_SUBPROTOCOL}, the-ticket`,
    });
    check('WebSocket without token -> 101 from tracking-service', ws.status === 101 && ws.message?.service === 'tracking-service', `status ${ws.status}`);
    check('WebSocket: the subprotocol is negotiated', ws.headers.get('sec-websocket-protocol') === WS_SUBPROTOCOL);
    check('WebSocket: the ticket reaches the service', ws.message?.headers['sec-websocket-protocol'] === `${WS_SUBPROTOCOL}, the-ticket`);
    const leaked = IDENTITY_HEADERS.filter((name) => ws.message?.headers[name.toLowerCase()] !== undefined);
    check('WebSocket: the identity headers of the client are removed', ws.message !== undefined && leaked.length === 0, leaked.join(', ') || 'none left');
    checkNoServerHeaders('WebSocket 101', 101, ws);
    checkSecurityHeaders('WebSocket 101', 101, ws);
    check('the public route is only that path', (await serviceOf('GET', '/ws/v1/tracking/other')) === 'web');

    await checkPublicConfig(spoofed);
    await checkWebRoute(reader, spoofed);
    await checkCatalog(reader, spoofed);
    await checkInventory(reader);
    await checkPayments(reader);

    const limitMs = IDLE_TIMEOUT_MS * IDLE_PERIODS;
    const [pinged, quiet] = await Promise.all([timeOpen('/idle/pinged', limitMs), timeOpen('/idle/quiet', limitMs)]);
    check(`idle WebSocket with pings is open after ${IDLE_PERIODS} timeouts`, pinged === undefined, pinged === undefined ? `${limitMs} ms` : `closed after ${pinged} ms`);
    check(`idle WebSocket without pings is closed at the ${IDLE_TIMEOUT_MS} ms timeout`, quiet >= IDLE_TIMEOUT_MS - 200 && quiet < IDLE_TIMEOUT_MS * 2, `closed after ${quiet} ms`);

    await checkRetries(retries);
    await checkRateLimits(sign(accessClaims({ 'cognito:groups': ['TENANT_OWNER'] })));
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
    tenantEcho.close();
    webEcho.close();
    trackingEcho.close();
    catalogEcho.close();
    inventoryEcho.close();
    paymentEcho.close();
    trackingEcho.closeAllConnections();
    for (const { server } of [retries.live, retries.cut, retries.other]) server.close();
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
