// Write load for the HPA of order-command-service (REQ-22, BM-49), through Kong. Run it with
// scripts/academy/hpa-load.sh, which follows the HPA, stops the load a minute after the new replica is ready and
// decides the result.
//
// Each iteration is three writes of order-command-service: create (CUSTOMER), payment-confirmation and
// acceptance (TENANT_OWNER). It never marks an order as ready, so it needs no couriers. RATE is in writes per
// second: a minute going up and HOLD at the rate. It stays under the 100/s per IP, route and pod of bm-rate-limit
// also when one pod of Kong takes everything. Kong counts by second, and the load is not even: 80 had a few 429.
//
// Environment (credentials only through the environment, never -e, never printed): BASE_URL, COGNITO_CLIENT_ID,
// COGNITO_REGION or COGNITO_ENDPOINT, PROD_LOAD_CUSTOMER_USERNAME / _PASSWORD, PROD_LOAD_OWNER_USERNAME / _PASSWORD,
// RATE (writes/s), HOLD (7m), CATALOG_WAIT_S (120), RUN_ID and K6_SUMMARY_PATH (hpa-load-summary.json).
import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';
import { headers, metricValue, newOrderHeaders, orderBody, signIn, tenantOf, waitForCatalog } from './lib/gateway.js';

const WRITES_PER_ITERATION = 3;
const MAX_RATE = 70;
const BASE_URL = (__ENV.BASE_URL || 'http://localhost:18080').replace(/\/+$/, '');
const RATE = Number(__ENV.RATE || 60);
const HOLD = __ENV.HOLD || '7m';
const REFERENCE = `k6 hpa-load ${__ENV.RUN_ID || 'manual'}`;
const SUMMARY_PATH = __ENV.K6_SUMMARY_PATH || 'hpa-load-summary.json';

if (!(RATE >= WRITES_PER_ITERATION && RATE <= MAX_RATE)) throw new Error(`RATE must be between ${WRITES_PER_ITERATION} and ${MAX_RATE} writes/s: ${__ENV.RATE}`);

const rateLimited = new Counter('rate_limited');
const unanswered = new Counter('unanswered');

export const options = {
  scenarios: {
    writes: {
      executor: 'ramping-arrival-rate',
      startRate: 0,
      timeUnit: '1m',
      stages: [
        { duration: '1m', target: Math.round((RATE / WRITES_PER_ITERATION) * 60) },
        { duration: HOLD, target: Math.round((RATE / WRITES_PER_ITERATION) * 60) },
      ],
      preAllocatedVUs: 50,
      maxVUs: 150,
      tags: { phase: 'load' },
    },
  },
  // Declared so that the summary has the tagged values. The limits are in apps/e2e-tests/src/hpa/evaluate.ts.
  thresholds: {
    'http_req_failed{phase:load}': ['rate<0.001'],
    'http_req_duration{phase:load}': ['p(95)<500'],
    'http_reqs{phase:load}': ['count>0'],
  },
  setupTimeout: '180s',
};

export function setup() {
  const customer = signIn('PROD_LOAD_CUSTOMER_USERNAME', 'PROD_LOAD_CUSTOMER_PASSWORD').access;
  const owner = signIn('PROD_LOAD_OWNER_USERNAME', 'PROD_LOAD_OWNER_PASSWORD').access;
  const tenantId = tenantOf(owner);
  waitForCatalog(BASE_URL, customer, tenantId);
  return { customer, owner, tenantId };
}

function write(path, body, token, name, expected) {
  const response = http.post(`${BASE_URL}/api/v1/orders${path}`, body, {
    headers: body === null ? headers(token, false) : newOrderHeaders(token),
    tags: { name },
  });
  if (response.status === 429) rateLimited.add(1);
  if (response.status === 0) unanswered.add(1);
  return check(response, { [`${name} -> ${expected}`]: (r) => r.status === expected }) ? response : undefined;
}

export default function ({ customer, owner, tenantId }) {
  const created = write('', orderBody(tenantId, REFERENCE), customer, 'create', 201);
  if (!created) return;
  const orderId = created.json('orderId');
  if (write(`/${orderId}/payment-confirmation`, null, owner, 'payment-confirmation', 204)) {
    write(`/${orderId}/acceptance`, null, owner, 'acceptance', 204);
  }
}

// Only these values: setup_data has the access tokens.
export function handleSummary(data) {
  const summary = {
    requests: metricValue(data, 'http_reqs{phase:load}', 'count'),
    errorRate: metricValue(data, 'http_req_failed{phase:load}', 'rate'),
    p95Ms: metricValue(data, 'http_req_duration{phase:load}', 'p(95)'),
    rateLimited: metricValue(data, 'rate_limited', 'count'),
    unanswered: metricValue(data, 'unanswered', 'count'),
    dropped: metricValue(data, 'dropped_iterations', 'count'),
  };
  return { [SUMMARY_PATH]: JSON.stringify(summary, null, 2) };
}
