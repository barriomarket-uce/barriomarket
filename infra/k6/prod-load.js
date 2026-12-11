// PROD load test through the public gateway (REQ-08, BM-35): about 50 requests/s for 2 minutes
// against Kong (the NLB in PROD, a kubectl port-forward in QA) with Cognito access tokens of two
// seed users of the demo tenant. Run it with scripts/academy/prod-load.sh, which also starts
// courier-sim and, afterwards, `nx run e2e-tests:prod-load-verify` (dispatch p99 < 1 s and
// projection lag p95 < 500 ms, like the release gate).
//
// Mix (requests per second at SCALE=1; every scenario is a constant-arrival-rate):
//   read_by_id  20/s  GET /api/v1/orders/{id} (CUSTOMER) of an order of the read pool
//   list        16/s  GET /api/v1/orders?limit=20, alternating TENANT_OWNER and CUSTOMER
//   create      10/s  POST /api/v1/orders (CUSTOMER); the order stays CREATED
//   flow         1/s  create -> payment-confirmation -> acceptance -> ready (4 requests): about
//                     4 requests/s and 120 orders in 2 minutes. Until TripCompleted exists (H3)
//                     each simulated courier takes a single trip, so courier-sim needs at least
//                     as many couriers as flows (prod-load.sh starts 200).
// Most of the traffic reads order-query-service, as in production; reads are 72 % of it.
//
// How responses are classified (the REQ-08 PROD limit is < 0.1 % errors, about 6 of 6,000):
//   - Only the requests of the scenarios carry the tag phase:load, and the thresholds use the
//     tagged submetrics. Cognito sign-in and the setup (read pool and its polling) are tagged
//     phase:setup and never count.
//   - No 404 is expected: the read model is eventually consistent, so setup() creates the read
//     pool and polls each order until order-query-service returns 200 before the load starts;
//     reads by id only use that pool. A listing never answers 404. The owner acts on orders of
//     its own tenant through order-command-service, which is strongly consistent.
//   - 429 is an error (it is a non-2xx/3xx status) and also has its own counter rate_limited with
//     the threshold count == 0: 50 requests/s from one IP must stay below the 100/s per IP of
//     bm-rate-limit (policy local, counted per Kong pod).
//   - Any other 4xx or 5xx is an error.
//
// Environment (credentials only through the environment, never -e, never printed):
//   BASE_URL (Kong proxy), COGNITO_REGION (us-east-1), COGNITO_CLIENT_ID (bm-api),
//   PROD_LOAD_CUSTOMER_USERNAME / PROD_LOAD_CUSTOMER_PASSWORD, PROD_LOAD_OWNER_USERNAME /
//   PROD_LOAD_OWNER_PASSWORD, SCALE (1; 0.2 in QA), DURATION (2m), POOL_SIZE (20), RUN_ID (random),
//   K6_SUMMARY_PATH (prod-load-summary.json, relative to the working directory).
import http from 'k6/http';
import { check, fail, sleep } from 'k6';
import { Counter } from 'k6/metrics';

// Same dispatch area as courier-sim (single source: apps/e2e-tests/dispatch-area.json)
const AREA = JSON.parse(open('../../apps/e2e-tests/dispatch-area.json'));

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:18080').replace(/\/+$/, '');
const REGION = __ENV.COGNITO_REGION || 'us-east-1';
const SCALE = Number(__ENV.SCALE || 1);
const DURATION = __ENV.DURATION || '2m';
const POOL_SIZE = Number(__ENV.POOL_SIZE || 20);
const POOL_WAIT_S = 30;
const RUN_ID = __ENV.RUN_ID || Math.random().toString(36).slice(2, 10);
const SUMMARY_PATH = __ENV.K6_SUMMARY_PATH || 'prod-load-summary.json';
const EARTH_KM_PER_DEGREE = 111.32;

if (!(SCALE > 0 && SCALE <= 2)) throw new Error(`SCALE must be in (0, 2]: ${__ENV.SCALE}`);
if (!Number.isInteger(POOL_SIZE) || POOL_SIZE < 1) throw new Error(`POOL_SIZE must be a positive integer: ${POOL_SIZE}`);

// Rates per minute, so SCALE also works below one iteration per second.
const PER_MINUTE = {
  read_by_id: Math.max(1, Math.round(20 * 60 * SCALE)),
  list: Math.max(1, Math.round(16 * 60 * SCALE)),
  create: Math.max(1, Math.round(10 * 60 * SCALE)),
  flow: Math.max(1, Math.round(1 * 60 * SCALE)),
};

function scenario(exec, rate, vus) {
  return {
    executor: 'constant-arrival-rate',
    exec,
    rate,
    timeUnit: '1m',
    duration: DURATION,
    preAllocatedVUs: vus,
    maxVUs: vus * 5,
    tags: { phase: 'load' },
  };
}

const rateLimited = new Counter('rate_limited');
const flowsCompleted = new Counter('flows_completed');
const flowsFailed = new Counter('flows_failed');

export const options = {
  scenarios: {
    read_by_id: scenario('readById', PER_MINUTE.read_by_id, 10),
    list: scenario('list', PER_MINUTE.list, 10),
    create: scenario('create', PER_MINUTE.create, 10),
    flow: scenario('flow', PER_MINUTE.flow, 5),
  },
  thresholds: {
    'http_req_failed{phase:load}': ['rate<0.001'],
    'http_req_duration{phase:load}': ['p(95)<500'],
    // Declared so that the summary carries the tagged count (read by prod-load-verify)
    'http_reqs{phase:load}': ['count>0'],
    rate_limited: ['count==0'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  setupTimeout: '120s',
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
      tags: { name: 'cognito-initiate-auth', phase: 'setup' },
    },
  );
  if (response.status !== 200) fail(`InitiateAuth for ${__ENV[usernameVar]} returned ${response.status}`);
  const token = response.json('AuthenticationResult.AccessToken');
  if (!token) fail(`InitiateAuth for ${__ENV[usernameVar]} returned a challenge`);
  return token;
}

/** Uniform random point within radiusKm of the center (same placement as courier-sim). */
function randomPoint() {
  const distanceKm = AREA.radiusKm * Math.sqrt(Math.random());
  const bearing = 2 * Math.PI * Math.random();
  return {
    lat: AREA.centerLat + (distanceKm * Math.cos(bearing)) / EARTH_KM_PER_DEGREE,
    lon:
      AREA.centerLon +
      (distanceKm * Math.sin(bearing)) / (EARTH_KM_PER_DEGREE * Math.cos((AREA.centerLat * Math.PI) / 180)),
  };
}

function orderBody() {
  const dropOff = randomPoint();
  return JSON.stringify({
    lines: [{ productId: 'SKU-LOAD-1', name: 'Seco de pollo', unitPrice: 4.5, quantity: 2 }],
    deliveryFee: 1.5,
    discount: 0,
    pickup: randomPoint(),
    deliveryAddress: { street: 'Av. Amazonas N24-03', reference: `k6 prod-load ${RUN_ID}`, lat: dropOff.lat, lon: dropOff.lon },
  });
}

function headers(token, json) {
  const result = { Authorization: `Bearer ${token}` };
  if (json) result['Content-Type'] = 'application/json';
  return result;
}

/** Counts a 429 on top of http_req_failed, so a rate-limited run is visible on its own. */
function observe(response) {
  if (response.status === 429) rateLimited.add(1);
  return response;
}

export function setup() {
  const customer = signIn('PROD_LOAD_CUSTOMER_USERNAME', 'PROD_LOAD_CUSTOMER_PASSWORD');
  const owner = signIn('PROD_LOAD_OWNER_USERNAME', 'PROD_LOAD_OWNER_PASSWORD');
  const setupTags = (name) => ({ name, phase: 'setup' });

  const pool = [];
  for (let i = 0; i < POOL_SIZE; i += 1) {
    const created = http.post(`${BASE_URL}/api/v1/orders`, orderBody(), {
      headers: headers(customer, true),
      tags: setupTags('pool-create'),
    });
    if (created.status !== 201) fail(`read pool: create returned ${created.status}`);
    pool.push(created.json('orderId'));
  }

  // Wait until order-query-service has projected every order of the pool (eventual consistency).
  let startedAt;
  for (const orderId of pool) {
    let read;
    for (let waited = 0; waited <= POOL_WAIT_S; waited += 0.25) {
      read = http.get(`${BASE_URL}/api/v1/orders/${orderId}`, {
        headers: headers(customer, false),
        tags: setupTags('pool-wait'),
        responseCallback: http.expectedStatuses(200, 404),
      });
      if (read.status === 200) break;
      sleep(0.25);
    }
    if (read.status !== 200) fail(`read pool: order ${orderId} not projected after ${POOL_WAIT_S} s`);
    // Start of the run in server time (createdAt of the first pool order): the verifier lists the
    // orders created from this instant, so the clock of this machine does not matter.
    if (!startedAt) startedAt = read.json('createdAt');
  }
  return { customer, owner, pool, startedAt };
}

export function readById({ customer, pool }) {
  const orderId = pool[Math.floor(Math.random() * pool.length)];
  const response = observe(
    http.get(`${BASE_URL}/api/v1/orders/${orderId}`, { headers: headers(customer, false), tags: { name: 'read-by-id' } }),
  );
  check(response, { 'read by id -> 200': (r) => r.status === 200 });
}

export function list({ customer, owner }) {
  const asOwner = __ITER % 2 === 0;
  const response = observe(
    http.get(`${BASE_URL}/api/v1/orders?limit=20`, {
      headers: headers(asOwner ? owner : customer, false),
      tags: { name: asOwner ? 'list-owner' : 'list-customer' },
    }),
  );
  check(response, { 'list -> 200': (r) => r.status === 200 });
}

export function create({ customer }) {
  const response = observe(
    http.post(`${BASE_URL}/api/v1/orders`, orderBody(), { headers: headers(customer, true), tags: { name: 'create' } }),
  );
  check(response, { 'create -> 201': (r) => r.status === 201 });
}

export function flow({ customer, owner }) {
  const created = observe(
    http.post(`${BASE_URL}/api/v1/orders`, orderBody(), { headers: headers(customer, true), tags: { name: 'flow-create' } }),
  );
  if (!check(created, { 'flow create -> 201': (r) => r.status === 201 })) {
    flowsFailed.add(1);
    return;
  }
  const orderId = created.json('orderId');
  for (const step of ['payment-confirmation', 'acceptance', 'ready']) {
    const response = observe(
      http.post(`${BASE_URL}/api/v1/orders/${orderId}/${step}`, null, { headers: headers(owner, false), tags: { name: step } }),
    );
    if (!check(response, { [`flow ${step} -> 204`]: (r) => r.status === 204 })) {
      flowsFailed.add(1);
      return;
    }
  }
  flowsCompleted.add(1);
}

function metricValue(data, metric, stat) {
  const entry = data.metrics[metric];
  return entry && entry.values[stat] !== undefined ? entry.values[stat] : 0;
}

export function handleSummary(data) {
  const startedAt = data.setup_data ? data.setup_data.startedAt : undefined;
  // setup_data holds the access tokens: it never goes to the summary file.
  const { setup_data: _tokens, ...results } = data;
  const thresholdsOk = Object.values(data.metrics).every(
    (metric) => !metric.thresholds || Object.values(metric.thresholds).every((t) => t.ok),
  );
  const report = [
    `prod-load run ${RUN_ID} against ${BASE_URL}: SCALE ${SCALE}, ${DURATION}`,
    `  rates per minute: read_by_id ${PER_MINUTE.read_by_id}, list ${PER_MINUTE.list}, create ${PER_MINUTE.create}, flow ${PER_MINUTE.flow}`,
    `  load requests: ${metricValue(data, 'http_reqs{phase:load}', 'count')} (${metricValue(data, 'http_reqs{phase:load}', 'rate').toFixed(2)}/s), failed ${(metricValue(data, 'http_req_failed{phase:load}', 'rate') * 100).toFixed(3)}%, 429: ${metricValue(data, 'rate_limited', 'count')}`,
    `  http_req_duration p95 ${metricValue(data, 'http_req_duration{phase:load}', 'p(95)').toFixed(1)} ms, p99 ${metricValue(data, 'http_req_duration{phase:load}', 'p(99)').toFixed(1)} ms`,
    `  flows completed: ${metricValue(data, 'flows_completed', 'count')}, failed: ${metricValue(data, 'flows_failed', 'count')}`,
    `  thresholds (errors < 0.1 %, p95 < 500 ms, no 429): ${thresholdsOk ? 'passed' : 'FAILED'}`,
    '',
  ].join('\n');
  return {
    stdout: report,
    // rate / timeUnit = completed-flow rate per second, as readK6Summary expects
    [SUMMARY_PATH]: JSON.stringify(
      { runId: RUN_ID, rate: PER_MINUTE.flow, timeUnit: '1m', scale: SCALE, startedAt, baseUrl: BASE_URL, ...results },
      null,
      2,
    ),
  };
}
