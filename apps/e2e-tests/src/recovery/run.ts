// Pod recovery test (REQ-18, BM-49), run by scripts/academy/pod-recovery.sh, which checks the cluster first.
// With constant traffic through Kong, and one change at a time:
//   1. a baseline without changes;
//   2. for web, order-query-service, order-command-service and tracking-service: deletes one pod, and then a
//      rollout restart, which gives every pod another address;
//   3. with PROFILE=full: deletes a pod of Kong, with the traffic coming through the NLB.
// A step ends when its replicas are ready, the old pods are gone and SETTLE_MS passed without a failure. Then it
// compares the orders that it sent with the ones that the API lists. LIMITS of evaluate.ts decide.
// Environment: PROFILE, BASE_URL, GATEWAY (tunnel or balancer), KUBE_CONTEXT, COGNITO_ENDPOINT, COGNITO_CLIENT_ID,
// PROD_LOAD_CUSTOMER_* and PROD_LOAD_OWNER_* (never printed), RUN_ID and REPORT_DIR.
// Exit code: 0 passed, 1 failed, 2 not valid (the port-forward failed: run it again).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import area from '../../dispatch-area.json' with { type: 'json' };
import { listOrdersSince, required, signIn } from '../lib/gateway-session.js';
import { isReplaced, kubectl, listPods } from '../lib/kube.js';
import { newOrderRequest } from '../lib/order-client.js';
import { pollUntil } from '../lib/order-query-client.js';
import { evaluate, SERVICES, type Profile, type Step, type StepKind } from './evaluate.js';
import { reconcile, Traffic } from './traffic.js';

const BASELINE_MS = 15_000;
const SETTLE_MS = 10_000;
/** A step that does not settle ends anyway, and its errors decide. */
const MAX_SETTLE_MS = 60_000;
const READY_TIMEOUT_MS = 240_000;
/** The clients may keep the address of a zone without Kong for the 60 s of the DNS record. */
const GATEWAY_MIN_MS = 90_000;
const POOL_SIZE = 10;
const CENTER = { lat: area.centerLat, lon: area.centerLon };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (text: string) => console.log(`[recovery] ${text}`);

interface ListedOrder {
  orderId: string;
  lines: { productId: string }[];
}

function newOrder(productId: string): unknown {
  const order = newOrderRequest(CENTER, CENTER);
  return { ...order, lines: [{ productId, name: 'Seco de pollo', unitPrice: 4.5, quantity: 1 }] };
}

/** One request of the preparation: any answer other than the expected one ends the run before a change. */
async function call(path: string, token: string, expected: number, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${required('BASE_URL')}${path}`, {
    method: expected === 200 ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status !== expected) throw new Error(`${path} returned ${response.status}, expected ${expected}`);
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
}

/** The orders that the traffic reads, and one that courier-sim delivered, for the route. */
async function prepare(customer: string, owner: string) {
  const create = async () => String((await call('/api/v1/orders', customer, 201, newOrder('REC-SETUP')))['orderId']);
  const trackedOrder = await create();
  for (const step of ['payment-confirmation', 'acceptance', 'ready']) await call(`/api/v1/orders/${trackedOrder}/${step}`, owner, 204);
  const pool: string[] = [];
  for (let i = 0; i < POOL_SIZE; i += 1) pool.push(await create());
  const read = (id: string) => call(`/api/v1/orders/${id}`, customer, 200).catch(() => ({}) as Record<string, unknown>);
  for (const id of pool) {
    const order = await pollUntil(() => read(id), (value) => value['orderId'] === id, { timeoutMs: 30_000, intervalMs: 250 });
    if (order['orderId'] !== id) throw new Error('The orders of the test did not reach order-query-service');
  }
  const track = () => call(`/api/v1/tracking/orders/${trackedOrder}/track`, customer, 200).catch(() => ({}) as Record<string, unknown>);
  const isDelivered = async () => (await read(trackedOrder))['status'] === 'DELIVERED' && ((await track())['points'] as unknown[] | undefined)?.length;
  if (!(await pollUntil(isDelivered, Boolean, { timeoutMs: 90_000, intervalMs: 500 }))) throw new Error('No courier delivered the order of the test');
  const createdAt = String((await read(trackedOrder))['createdAt']);
  return { pool, trackedOrder, createdAt };
}

async function change(kind: StepKind, service: string, traffic: Traffic, replicas: number): Promise<Step> {
  const [namespace, selector] =
    kind === 'gateway' ? ['bm-edge', 'app.kubernetes.io/name=kong,app.kubernetes.io/component=app'] : ['bm-apps', `app=${service}`];
  const before = (await listPods(namespace, selector)).filter(({ terminating }) => !terminating);
  const chosen = before.find(({ ready }) => ready)?.name;
  if (before.length !== replicas || chosen === undefined) throw new Error(`${service} has ${before.length} pods before the step, expected ${replicas}`);

  const startedAt = traffic.now();
  if (kind === 'rollout') await kubectl('-n', namespace, 'rollout', 'restart', `deployment/${service}`);
  else await kubectl('-n', namespace, 'delete', 'pod', chosen, '--wait=false');
  const old = kind === 'rollout' ? before.map(({ name }) => name) : [chosen];
  const pods = await pollUntil(() => listPods(namespace, selector), (now) => isReplaced(now, old, replicas), { timeoutMs: READY_TIMEOUT_MS, intervalMs: 500 });
  if (!isReplaced(pods, old, replicas)) throw new Error(`${service} was not ready ${READY_TIMEOUT_MS / 1000} s after the ${kind}`);
  const readyAt = traffic.now();

  const minimum = kind === 'gateway' ? startedAt + GATEWAY_MIN_MS : 0;
  while (traffic.now() < minimum || (traffic.cleanFor(readyAt) < SETTLE_MS && traffic.now() - readyAt < MAX_SETTLE_MS)) await sleep(250);
  log(`${kind} ${service}: replicas ready after ${((readyAt - startedAt) / 1000).toFixed(1)} s`);
  return { kind, service, startedAt, readyAt, endedAt: traffic.now() };
}

async function main(): Promise<number> {
  const profile = required('PROFILE') as Profile;
  const replicas = profile === 'full' ? 2 : 1;
  const baseUrl = required('BASE_URL');
  const customerToken = await signIn(required('PROD_LOAD_CUSTOMER_USERNAME'), required('PROD_LOAD_CUSTOMER_PASSWORD'));
  const owner = await signIn(required('PROD_LOAD_OWNER_USERNAME'), required('PROD_LOAD_OWNER_PASSWORD'));
  const { pool, trackedOrder, createdAt } = await prepare(customerToken, owner);
  const traffic = new Traffic({
    baseUrl,
    customerToken,
    pool,
    trackedOrder,
    runId: required('RUN_ID'),
    tunnel: required('GATEWAY') === 'tunnel',
    newOrder,
  });

  const steps: Step[] = [];
  traffic.start();
  try {
    log(`Baseline of ${BASELINE_MS / 1000} s against ${baseUrl}`);
    await sleep(BASELINE_MS);
    steps.push({ kind: 'baseline', startedAt: 0, readyAt: 0, endedAt: traffic.now() });
    for (const service of SERVICES) {
      steps.push(await change('delete', service, traffic, replicas));
      steps.push(await change('rollout', service, traffic, replicas));
    }
    if (profile === 'full') steps.push(await change('gateway', 'kong', traffic, replicas));
  } finally {
    await traffic.stop();
  }

  // order-query-service lists an order a moment after its 201
  const compare = async () => {
    const listed = await listOrdersSince<ListedOrder>(baseUrl, owner, createdAt);
    return reconcile(traffic.orders, listed.map(({ orderId, lines }) => ({ orderId, productId: lines[0]?.productId ?? '' })));
  };
  const orders = await pollUntil(compare, ({ lost }) => lost.length === 0, { timeoutMs: 60_000, intervalMs: 3000 });

  const verdict = evaluate(profile, steps, traffic.samples, orders);
  console.log(`\n${verdict.markdown}`);
  const directory = required('REPORT_DIR');
  writeFileSync(join(directory, 'pod-recovery.md'), `${verdict.markdown}\n`);
  const failures = traffic.samples.filter(({ outcome }) => outcome !== 'ok');
  writeFileSync(join(directory, 'pod-recovery.json'), JSON.stringify({ profile, outcome: verdict.outcome, steps: verdict.steps, orders, failures }, null, 2));
  return { passed: 0, failed: 1, invalid: 2 }[verdict.outcome];
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
