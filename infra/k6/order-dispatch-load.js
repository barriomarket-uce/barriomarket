// HU-01 load test for the release gate (BM-26): k6 against order-command-service in Docker Compose.
// Not smoke.js: scripts/academy/up.sh runs that one against Kong with Cognito tokens. This test talks
// to the service directly (Compose or a port-forward), so it sends the identity headers that Kong
// would set from the token (ADR-014): the customer creates the order, the merchant owner moves it.
//
// Each iteration is one order flow of 4 requests: create -> payment-confirmation -> acceptance ->
// ready. With the default 3 flows/s for 60 s that is about 180 orders and 12 requests/s. RATE flows
// start every TIME_UNIT, so rates below 1 flow/s are RATE=1 TIME_UNIT=4s (one flow every 4 s). A
// courier is busy until it delivers, so courier-sim runs at least as many couriers as orders (200 in
// the release gate) and no order waits for a delivery. After k6, `nx run e2e-tests:load-verify` checks that
// every order got its CourierAssigned and that the p99 of dispatch_assignment_seconds is below 1 s.
//
//   k6 run -e RUN_ID=<id> infra/k6/order-dispatch-load.js
//
// Environment: ORDER_BASE_URL (http://localhost:8081), RUN_ID (random), RATE (3 flows per TIME_UNIT),
// TIME_UNIT (1s), DURATION (60s), PRE_ALLOCATED_VUS (20), MAX_VUS (60), K6_SUMMARY_PATH
// (k6-summary.json, relative to the working directory: run k6 from the repository root).
import http from 'k6/http';
import { check } from 'k6';
import { sha256 } from 'k6/crypto';
import { Counter } from 'k6/metrics';

// Same dispatch area as courier-sim and the E2E tests (single source: apps/e2e-tests/dispatch-area.json)
const AREA = JSON.parse(open('../../apps/e2e-tests/dispatch-area.json'));

const BASE_URL = (__ENV.ORDER_BASE_URL || 'http://localhost:8081').replace(/\/+$/, '');
const RUN_ID = __ENV.RUN_ID || Math.random().toString(36).slice(2, 10);
const RATE = Number(__ENV.RATE || 3);
const TIME_UNIT = __ENV.TIME_UNIT || '1s';
const SUMMARY_PATH = __ENV.K6_SUMMARY_PATH || 'k6-summary.json';
const EARTH_KM_PER_DEGREE = 111.32;

if (!/^[A-Za-z0-9]{1,12}$/.test(RUN_ID)) {
  throw new Error(`RUN_ID must be 1-12 letters or digits: ${RUN_ID}`);
}
if (!Number.isInteger(RATE) || RATE < 1) {
  throw new Error(`RATE must be a positive integer (use TIME_UNIT for slower rates): ${RATE}`);
}
if (!/^[1-9][0-9]*(ms|s|m)$/.test(TIME_UNIT)) {
  throw new Error(`TIME_UNIT must be a k6 duration such as 1s, 4s or 500ms: ${TIME_UNIT}`);
}

// The start of every tenant of this run, which tells its events apart. A tenant is a UUID, so it cannot carry
// RUN_ID as text. Same rule as tenantPrefix in apps/e2e-tests/src/load/run-tenants.ts.
const RUN_HASH = sha256(RUN_ID, 'hex');
const TENANT_PREFIX = `${RUN_HASH.slice(0, 8)}-${RUN_HASH.slice(8, 12)}-`;

const flowsCompleted = new Counter('flows_completed');
const flowsFailed = new Counter('flows_failed');

export const options = {
  scenarios: {
    order_flows: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: TIME_UNIT,
      duration: __ENV.DURATION || '60s',
      preAllocatedVUs: Number(__ENV.PRE_ALLOCATED_VUS || 20),
      maxVUs: Number(__ENV.MAX_VUS || 60),
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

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

export default function orderFlow() {
  // One tenant per flow spreads the orders over the 6 partitions; the prefix lets the verifier
  // pick the events of this run.
  const tenantId = TENANT_PREFIX + crypto.randomUUID().slice(TENANT_PREFIX.length);
  const customerHeaders = { 'X-User-Id': 'load-customer', 'X-User-Groups': 'CUSTOMER', 'Content-Type': 'application/json' };
  const ownerHeaders = { 'X-Tenant-Id': tenantId, 'X-User-Id': 'load-owner', 'X-User-Groups': 'TENANT_OWNER' };
  const dropOff = randomPoint();
  const body = JSON.stringify({
    tenantId,
    lines: [{ productId: 'SKU-LOAD-1', name: 'Seco de pollo', unitPrice: 4.5, quantity: 2 }],
    deliveryFee: 1.5,
    discount: 0,
    pickup: randomPoint(),
    deliveryAddress: { street: 'Av. Amazonas N24-03', reference: 'k6', lat: dropOff.lat, lon: dropOff.lon },
  });

  const created = http.post(`${BASE_URL}/api/v1/orders`, body, { headers: customerHeaders, tags: { name: 'create' } });
  if (!check(created, { 'create is 201': (r) => r.status === 201 })) {
    flowsFailed.add(1);
    return;
  }
  const orderId = created.json('orderId');
  for (const step of ['payment-confirmation', 'acceptance', 'ready']) {
    const response = http.post(`${BASE_URL}/api/v1/orders/${orderId}/${step}`, null, {
      headers: ownerHeaders,
      tags: { name: step },
    });
    if (!check(response, { [`${step} is 204`]: (r) => r.status === 204 })) {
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
  const p95 = metricValue(data, 'http_req_duration', 'p(95)');
  const p99 = metricValue(data, 'http_req_duration', 'p(99)');
  const failed = metricValue(data, 'http_req_failed', 'rate');
  const thresholdsOk = Object.values(data.metrics).every(
    (metric) => !metric.thresholds || Object.values(metric.thresholds).every((t) => t.ok),
  );
  const report = [
    `order-dispatch-load run ${RUN_ID}: ${RATE} flows per ${TIME_UNIT} against ${BASE_URL}`,
    `  flows completed: ${metricValue(data, 'flows_completed', 'count')}, failed: ${metricValue(data, 'flows_failed', 'count')}`,
    `  requests: ${metricValue(data, 'http_reqs', 'count')} (${metricValue(data, 'http_reqs', 'rate').toFixed(2)}/s), failed ${(failed * 100).toFixed(2)}%`,
    `  http_req_duration p95 ${p95.toFixed(1)} ms, p99 ${p99.toFixed(1)} ms, max ${metricValue(data, 'http_req_duration', 'max').toFixed(1)} ms`,
    `  thresholds (http_req_failed < 1%, p95 < 500 ms): ${thresholdsOk ? 'passed' : 'FAILED'}`,
    '',
  ].join('\n');
  return {
    stdout: report,
    [SUMMARY_PATH]: JSON.stringify({ runId: RUN_ID, rate: RATE, timeUnit: TIME_UNIT, baseUrl: BASE_URL, ...data }, null, 2),
  };
}
