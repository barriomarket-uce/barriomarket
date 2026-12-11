// Smoke test of an AWS Academy environment through Kong (ADR-014), run by scripts/academy/up.sh
// after the microservices are deployed. In QA a failure is a warning; in PROD it fails up.sh.
//
// Signs in two seed users of the demo tenant with Cognito InitiateAuth (bm-api client) and checks:
//   - HU-01 commands through Kong: create (CUSTOMER) -> 201, then payment-confirmation,
//     acceptance and ready (TENANT_OWNER) -> 204;
//   - no token -> 401; an ID token -> 401 (Kong only holds the access-token key);
//   - CUSTOMER on acceptance -> 403 (RBAC of order-command-service);
//   - with SMOKE_TENANTS=1 (auth-tenant-service deployed): GET /api/v1/tenants/{tenant_id} with the
//     owner token -> 200 and with the customer token -> 403;
//   - with SMOKE_ORDER_QUERY=1 (order-query-service deployed): GET /api/v1/orders/{id} of the order
//     just created, with the customer token, polled for up to ORDER_QUERY_WAIT_S (10) seconds because
//     the read model is eventually consistent -> 200 with the customer as owner of the order. The
//     cross-tenant 404 is not checked: every seed user belongs to the demo tenant, so there is no
//     owner of another tenant to sign in with (covered by the IT and E2E tests instead);
//   - a burst above the 100 requests/s per IP limit of bm-rate-limit -> 429.
//
// Environment (credentials are read from the environment, never from -e, and never printed):
//   BASE_URL (Kong proxy, e.g. http://localhost:18080), COGNITO_REGION (us-east-1),
//   COGNITO_CLIENT_ID (bm-api), SMOKE_CUSTOMER_USERNAME / SMOKE_CUSTOMER_PASSWORD,
//   SMOKE_OWNER_USERNAME / SMOKE_OWNER_PASSWORD, BURST_SIZE (300), BURST_ROUNDS (3), SMOKE_TENANTS (0),
//   SMOKE_ORDER_QUERY (0), ORDER_QUERY_WAIT_S (10).
//   up.sh passes BURST_SIZE=150 in QA: kubectl port-forward on Windows refuses part of 300
//   parallel connections, while 150 still exceeds the limit by 50 %. PROD (NLB) keeps 300.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import encoding from 'k6/encoding';
import { Counter, Gauge } from 'k6/metrics';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:18080').replace(/\/+$/, '');
const REGION = __ENV.COGNITO_REGION || 'us-east-1';
const RATE_LIMIT_PER_SECOND = 100; // infra/kong/gateway-plugins.mjs
const BURST_SIZE = Number(__ENV.BURST_SIZE || RATE_LIMIT_PER_SECOND * 3);
const BURST_ROUNDS = Number(__ENV.BURST_ROUNDS || 3);
const SMOKE_TENANTS = __ENV.SMOKE_TENANTS === '1';
const SMOKE_ORDER_QUERY = __ENV.SMOKE_ORDER_QUERY === '1';
const ORDER_QUERY_WAIT_S = Number(__ENV.ORDER_QUERY_WAIT_S || 10);

export const options = {
  vus: 1,
  iterations: 1,
  batch: BURST_SIZE,
  batchPerHost: BURST_SIZE,
  thresholds: { checks: ['rate==1'] },
};

function env(name) {
  const value = __ENV[name];
  if (!value) fail(`${name} is not set`);
  return value;
}

function signIn(usernameVar, passwordVar) {
  const response = http.post(
    `https://cognito-idp.${REGION}.amazonaws.com/`,
    JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: env('COGNITO_CLIENT_ID'),
      AuthParameters: { USERNAME: env(usernameVar), PASSWORD: env(passwordVar) },
    }),
    {
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
      },
      tags: { name: 'cognito-initiate-auth' },
    },
  );
  if (response.status !== 200) fail(`InitiateAuth for ${__ENV[usernameVar]} returned ${response.status}`);
  const result = response.json('AuthenticationResult');
  if (!result) fail(`InitiateAuth for ${__ENV[usernameVar]} returned a challenge`);
  return { access: result.AccessToken, id: result.IdToken };
}

function claims(token) {
  return JSON.parse(encoding.b64decode(token.split('.')[1], 'rawurl', 's'));
}

export function setup() {
  const customer = signIn('SMOKE_CUSTOMER_USERNAME', 'SMOKE_CUSTOMER_PASSWORD');
  const owner = signIn('SMOKE_OWNER_USERNAME', 'SMOKE_OWNER_PASSWORD');
  const customerClaims = claims(customer.access);
  const ownerClaims = claims(owner.access);
  check(customerClaims, {
    'customer token: token_use=access': (c) => c.token_use === 'access',
    'customer token: group CUSTOMER': (c) => (c['cognito:groups'] || []).includes('CUSTOMER'),
    'customer token: tenant_id claim': (c) => typeof c.tenant_id === 'string' && c.tenant_id.length > 0,
  });
  check(ownerClaims, {
    'owner token: group TENANT_OWNER': (c) => (c['cognito:groups'] || []).includes('TENANT_OWNER'),
    'owner token: same tenant as the customer': (c) => c.tenant_id === customerClaims.tenant_id,
  });
  return { customer, owner, tenantId: ownerClaims.tenant_id };
}

function post(path, token, body, name) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return http.post(`${BASE_URL}${path}`, body === undefined ? null : JSON.stringify(body), {
    headers,
    tags: { name },
    responseCallback: http.expectedStatuses({ min: 200, max: 499 }),
  });
}

function get(path, token, name) {
  return http.get(`${BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    tags: { name },
    responseCallback: http.expectedStatuses({ min: 200, max: 499 }),
  });
}

const ORDER = {
  lines: [{ productId: 'SKU-SMOKE-1', name: 'Seco de pollo', unitPrice: 4.5, quantity: 2 }],
  deliveryFee: 1.5,
  discount: 0,
  pickup: { lat: -0.1807, lon: -78.4678 },
  deliveryAddress: { street: 'Av. Amazonas N24-03', reference: 'k6 smoke', lat: -0.1865, lon: -78.4805 },
};

// One gauge per step with the last HTTP status, so handleSummary can print what was observed.
const STEPS = {
  create: 'create (CUSTOMER)',
  'payment-confirmation': 'payment-confirmation (TENANT_OWNER)',
  acceptance: 'acceptance (TENANT_OWNER)',
  ready: 'ready (TENANT_OWNER)',
  no_token: 'create without token',
  id_token: 'create with an ID token',
  forbidden: 'acceptance by CUSTOMER',
  tenant_owner: 'GET tenant (TENANT_OWNER)',
  tenant_customer: 'GET tenant (CUSTOMER)',
  order_query: 'GET order (CUSTOMER, order-query-service)',
};
const statusGauges = Object.fromEntries(
  Object.keys(STEPS).map((key) => [key, new Gauge(`smoke_status_${key.replace(/-/g, '_')}`)]),
);
const burstSent = new Counter('smoke_burst_requests');
const burst429 = new Counter('smoke_burst_429');

function record(key, response) {
  statusGauges[key].add(response.status);
}

export default function smoke({ customer, owner, tenantId }) {
  const created = post('/api/v1/orders', customer.access, ORDER, 'create');
  record('create', created);
  if (!check(created, { 'create -> 201': (r) => r.status === 201 })) return;
  const orderId = created.json('orderId');

  for (const step of ['payment-confirmation', 'acceptance', 'ready']) {
    const response = post(`/api/v1/orders/${orderId}/${step}`, owner.access, undefined, step);
    record(step, response);
    check(response, { [`${step} -> 204`]: (r) => r.status === 204 });
  }

  const anonymous = post('/api/v1/orders', null, ORDER, 'no-token');
  record('no_token', anonymous);
  check(anonymous, { 'no token -> 401': (r) => r.status === 401 });

  const withIdToken = post('/api/v1/orders', customer.id, ORDER, 'id-token');
  record('id_token', withIdToken);
  check(withIdToken, { 'ID token -> 401': (r) => r.status === 401 });

  const forbidden = post(`/api/v1/orders/${orderId}/acceptance`, customer.access, undefined, 'forbidden');
  record('forbidden', forbidden);
  check(forbidden, { 'CUSTOMER on acceptance -> 403': (r) => r.status === 403 });

  if (SMOKE_TENANTS) {
    const ownTenant = get(`/api/v1/tenants/${tenantId}`, owner.access, 'tenant-owner');
    record('tenant_owner', ownTenant);
    check(ownTenant, {
      'owner GET own tenant -> 200': (r) => r.status === 200,
      'owner GET own tenant: ACTIVE': (r) => r.status === 200 && r.json('status') === 'ACTIVE',
    });
    const asCustomer = get(`/api/v1/tenants/${tenantId}`, customer.access, 'tenant-customer');
    record('tenant_customer', asCustomer);
    check(asCustomer, { 'CUSTOMER GET tenant -> 403': (r) => r.status === 403 });
  }

  if (SMOKE_ORDER_QUERY) {
    // Eventual consistency: 404 until the projection has the order; poll every 250 ms.
    let read = get(`/api/v1/orders/${orderId}`, customer.access, 'order-query');
    for (let waited = 0; read.status === 404 && waited < ORDER_QUERY_WAIT_S; waited += 0.25) {
      sleep(0.25);
      read = get(`/api/v1/orders/${orderId}`, customer.access, 'order-query');
    }
    record('order_query', read);
    check(read, {
      'customer GET own order -> 200': (r) => r.status === 200,
      'customer GET own order: same order and customer': (r) =>
        r.status === 200 && r.json('orderId') === orderId && r.json('customerId') === claims(customer.access).sub,
    });
  }

  // Burst: acceptance of random ids as the owner (404 from the service until Kong answers 429).
  let limited = 0;
  let sent = 0;
  for (let round = 0; round < BURST_ROUNDS && limited === 0; round += 1) {
    const requests = Array.from({ length: BURST_SIZE }, () => [
      'POST',
      `${BASE_URL}/api/v1/orders/${crypto.randomUUID()}/acceptance`,
      null,
      {
        headers: { Authorization: `Bearer ${owner.access}` },
        tags: { name: 'burst' },
        responseCallback: http.expectedStatuses(404, 429),
      },
    ]);
    const responses = http.batch(requests);
    sent += responses.length;
    limited += responses.filter((r) => r.status === 429).length;
  }
  burstSent.add(sent);
  burst429.add(limited);
  check(limited, { 'burst -> 429': (n) => n > 0 });
}

export function handleSummary(data) {
  const checks = data.root_group.checks.concat(...data.root_group.groups.map((g) => g.checks));
  const metric = (name, stat) => (data.metrics[name] ? data.metrics[name].values[stat] : undefined);
  const lines = [`smoke against ${BASE_URL}`];
  for (const [key, label] of Object.entries(STEPS)) {
    lines.push(`  ${label}: ${metric(`smoke_status_${key.replace(/-/g, '_')}`, 'value') ?? 'not run'}`);
  }
  lines.push(
    `  burst (limit ${RATE_LIMIT_PER_SECOND}/s): ${metric('smoke_burst_requests', 'count') ?? 0} requests, ${metric('smoke_burst_429', 'count') ?? 0} x 429`,
  );
  for (const c of checks) lines.push(`  [${c.fails === 0 ? 'ok' : 'FAIL'}] ${c.name}`);
  lines.push('');
  return { stdout: lines.join('\n') };
}
