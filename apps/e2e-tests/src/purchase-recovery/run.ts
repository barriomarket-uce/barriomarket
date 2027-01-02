// Outages of a purchase in a cluster (BM-67), run by scripts/academy/purchase-recovery.sh, which checks the cluster first.
// With customers that buy, pay, cancel and are rejected, and repeat what fails, and with reads that nobody repeats:
//   ONLY=inventory   a rollout restart of the only replica of inventory-service, and then the deletion of its pod;
//   ONLY=database    a restart of the database, with every route of orders, payments, stock and stores.
// First, demo-customer cancels the orders that other tests left without paying. Before each step it waits until nothing is
// on its way and no order is left to be paid, and reads the orders, the stock and the money. After it, the same state has
// to follow from that one. Nothing adjusts the stock between the two. LIMITS of evaluate.ts decide.
// Environment: ONLY, TARGET (academy or kind), DATABASE (RDS instance, or container of PostgreSQL), AWS_REGION, BASE_URL,
// TENANTS_URL (auth-tenant-service without Kong; if it is empty, its routes are not measured), PSQL_POD, KAFKA_PORT, GATEWAY,
// KUBE_CONTEXT, COGNITO_ENDPOINT, COGNITO_CLIENT_ID, PROD_LOAD_CUSTOMER_* and PROD_LOAD_OWNER_* (never printed), and REPORT_DIR.
// It stops when the file "running" of REPORT_DIR is deleted, which is how the script interrupts it.
// Exit code: 0 passed, 1 failed, 2 not valid (the port-forward failed: run it again).
import { execFile, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { DISPATCH_AREA } from '../lib/config.js';
import { acceptedOrder, call, createdOrder, fillStock, orderOf, sleep, type Tokens } from '../lib/gateway-orders.js';
import { required, signIn, tenantOf } from '../lib/gateway-session.js';
import { sendJson } from '../lib/http.js';
import { getJson, isReplaced, kubectl, listPods } from '../lib/kube.js';
import { pollUntil } from '../lib/order-query-client.js';
import { Shop, type Attempt } from '../purchase/shop.js';
import { clusterSource, snapshotAtRest, type Source } from '../purchase/snapshot.js';
import type { Snapshot } from '../purchase/consistency.js';
import { networkFailure } from '../recovery/traffic.js';
import { problemsSince, prove } from './check.js';
import { classify, evaluate, type RouteName, type Sample, type Step, type StepKind } from './evaluate.js';

const BEFORE_MS = 10_000;
/** A step ends after this long without a failure. */
const SETTLE_MS = 10_000;
/** One that does not settle ends anyway, and its failures decide. */
const MAX_SETTLE_MS = 90_000;
const READY_TIMEOUT_MS = 240_000;
const DATABASE_TIMEOUT_MS = 600_000;
/** An order that nobody pays is open for 15 minutes. The ones of demo-customer are cancelled first; the rest are waited for. */
const QUIET_TIMEOUT_MS = 16 * 60_000;
const REST_TIMEOUT_MS = 180_000;
/** Above the limit of any route, so a slow answer is measured. */
const REQUEST_MS = 20_000;
/** The container of PostgreSQL is down for about as long as an RDS instance that restarts. */
const KIND_DOWN_MS = 20_000;
const INVENTORY = 'app=inventory-service';

const run = promisify(execFile);
const log = (text: string) => console.log(`[purchase-recovery] ${new Date().toTimeString().slice(0, 8)} ${text}`);

interface Probe {
  route: RouteName;
  perSecond: number;
  url: string;
  method?: string;
  headers: Record<string, string>;
  body?: unknown;
}

/** What one step sends, and how each request ended. */
class Traffic {
  readonly samples: Sample[] = [];
  readonly shop: Shop;
  private readonly startedAt = performance.now();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly pending = new Set<Promise<void>>();
  private readonly tunnel = required('GATEWAY') === 'tunnel';

  constructor(
    private readonly probes: Probe[],
    { customer, owner }: Tokens,
    isDatabase: boolean,
  ) {
    this.shop = new Shop({
      gateway: required('BASE_URL'),
      tokens: { customer, merchant: owner },
      tenantId: tenantOf(owner),
      accepts: true,
      // With the probes, under the 100 requests/s of Kong also while everybody repeats
      ordersPerSecond: isDatabase ? 2 : 4,
      maxPending: 30,
      retryMs: 1_000,
      patienceMs: DATABASE_TIMEOUT_MS,
      requestMs: REQUEST_MS,
      onAttempt: (attempt) => this.add(attempt),
    });
  }

  now(): number {
    return performance.now() - this.startedAt;
  }

  start(): void {
    void this.shop.open();
    for (const probe of this.probes) {
      this.timers.push(
        setInterval(() => {
          const request = this.send(probe).finally(() => this.pending.delete(request));
          this.pending.add(request);
        }, 1000 / probe.perSecond),
      );
    }
  }

  /** Nobody else comes in; the customers that are inside end their purchase. */
  async stop(): Promise<void> {
    this.timers.forEach(clearInterval);
    this.shop.stop();
    await Promise.all(this.pending);
    await this.shop.close();
  }

  /** Waits until nothing failed for SETTLE_MS, counted from a moment. */
  async settle(since: number): Promise<void> {
    const cleanFor = () => this.now() - Math.max(since, ...this.samples.filter(({ outcome }) => outcome !== 'ok').map(({ sentAt }) => sentAt));
    while (cleanFor() < SETTLE_MS && this.now() - since < MAX_SETTLE_MS) await sleep(250);
  }

  private add({ step, sentAt, ms, status, error }: Attempt): void {
    this.record(step, sentAt, ms, status, error);
  }

  private record(route: RouteName, sentAt: number, ms: number, status?: number, error?: unknown): void {
    const result = status === undefined ? networkFailure(error, this.tunnel) : classify(route, status);
    this.samples.push({ route, sentAt: sentAt - this.startedAt, ms, outcome: result.outcome === 'wrong' ? 'error' : result.outcome, detail: result.detail });
  }

  private async send({ route, url, method = 'GET', headers, body }: Probe): Promise<void> {
    const sentAt = performance.now();
    try {
      const response = await fetch(url, {
        method,
        headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_MS),
      });
      await response.text();
      this.record(route, sentAt, performance.now() - sentAt, response.status);
    } catch (error) {
      this.record(route, sentAt, performance.now() - sentAt, undefined, error);
    }
  }
}

/** The requests that nobody repeats, with an order that is paid and another one that is closed. */
async function probesOf(isDatabase: boolean, tokens: Tokens): Promise<Probe[]> {
  const api = `${required('BASE_URL')}/api/v1`;
  const tenantId = tenantOf(tokens.owner);
  const newOrder = orderOf(tenantId, { lat: DISPATCH_AREA.centerLat, lon: DISPATCH_AREA.centerLon });
  const paid = await acceptedOrder(tokens, newOrder);
  const customer = { Authorization: `Bearer ${tokens.customer}` };
  const owner = { Authorization: `Bearer ${tokens.owner}` };
  const perSecond = isDatabase ? 1 : 10;
  const probes: Probe[] = [
    { route: 'read stock', perSecond, url: `${api}/inventory`, headers: owner },
    { route: 'availability', perSecond, url: `${api}/inventory/stores/${tenantId}/availability`, headers: customer },
    { route: 'read order', perSecond: isDatabase ? 1 : 5, url: `${api}/orders/${paid}`, headers: customer },
  ];
  if (!isDatabase) return probes;

  const closed = await createdOrder(tokens.customer, newOrder);
  await call(`/api/v1/orders/${closed}/cancellation`, tokens.customer, 204, { reason: 'Outage test' });
  probes.push(
    { route: 'list orders', perSecond, url: `${api}/orders?limit=20`, headers: owner },
    { route: 'read payment', perSecond, url: `${api}/payments/${paid}`, headers: customer },
    { route: 'ready', perSecond, method: 'POST', url: `${api}/orders/${closed}/ready`, headers: owner },
  );
  const direct = process.env['TENANTS_URL'];
  if (!direct) {
    log('There is no TENANTS_URL: the routes of auth-tenant-service are not measured');
    return probes;
  }
  // What Kong would set for an administrator, whose sign-in needs the code of a telephone
  const admin = { 'X-User-Id': 'purchase-recovery', 'X-User-Groups': 'GLOBAL_ADMIN' };
  const { body: tenant } = await sendJson<{ plan?: string }>('GET', `${direct}/api/v1/tenants/${tenantId}`, admin);
  if (!tenant?.plan) throw new Error('auth-tenant-service did not give the plan of the store');
  const { plan } = tenant;
  // The Kong of the local cluster does not reach auth-tenant-service, which runs in Docker Compose
  if (required('TARGET') === 'academy') {
    probes.push(
      { route: 'read tenant', perSecond, url: `${api}/tenants/${tenantId}`, headers: owner },
      { route: 'list users', perSecond, url: `${api}/tenants/${tenantId}/users`, headers: owner },
    );
  }
  probes.push(
    { route: 'read tenant, without Kong', perSecond, url: `${direct}/api/v1/tenants/${tenantId}`, headers: admin },
    { route: 'change plan, without Kong', perSecond, method: 'PUT', url: `${direct}/api/v1/tenants/${tenantId}/plan`, headers: admin, body: { plan } },
  );
  return probes;
}

/** Pods of the services, with the restarts of their containers. */
async function restartsOf(): Promise<Map<string, number>> {
  type Pods = { items: { metadata: { name: string; labels?: Record<string, string> }; status: { phase: string; containerStatuses?: { restartCount: number }[] } }[] };
  const { items } = await getJson<Pods>('-n', 'bm-apps', 'pods');
  const running = items.filter(({ metadata, status }) => status.phase === 'Running' && metadata.labels?.['job-name'] === undefined);
  return new Map(running.map(({ metadata, status }) => [metadata.name, (status.containerStatuses ?? []).reduce((sum, { restartCount }) => sum + restartCount, 0)]));
}

/** Changes the only pod of inventory-service, and tells when the new one was ready. */
async function replaceInventory(kind: 'rollout' | 'delete', traffic: Traffic): Promise<number | undefined> {
  const old = (await listPods('bm-apps', INVENTORY)).map(({ name }) => name);
  if (old.length !== 1 || !old[0]) throw new Error(`inventory-service has ${old.length} pods, expected 1`);
  if (kind === 'rollout') await kubectl('-n', 'bm-apps', 'rollout', 'restart', 'deployment/inventory-service');
  else await kubectl('-n', 'bm-apps', 'delete', 'pod', old[0], '--wait=false');
  const pods = await pollUntil(() => listPods('bm-apps', INVENTORY), (now) => isReplaced(now, old, 1), { timeoutMs: READY_TIMEOUT_MS, intervalMs: 500 });
  return isReplaced(pods, old, 1) ? traffic.now() : undefined;
}

/** Follows the time at which PostgreSQL started, from a pod: another one means that it restarted and accepts connections. */
function watchDatabase(): { state: () => string; stop: () => void } {
  const loop = `while :; do psql -tAX -c 'SELECT extract(epoch FROM pg_postmaster_start_time())' 2>/dev/null || echo down; sleep 0.5; done`;
  const child = spawn('kubectl', ['--context', required('KUBE_CONTEXT'), '-n', 'bm-apps', 'exec', required('PSQL_POD'), '--', 'env', 'PGCONNECT_TIMEOUT=2', 'sh', '-c', loop], { stdio: ['ignore', 'pipe', 'ignore'] });
  let state = '';
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (line.trim() === '') return;
    if (line !== state && state !== '') log(line === 'down' ? 'The database does not accept connections' : 'The database accepts connections');
    state = line;
  });
  return { state: () => state, stop: () => void child.kill() };
}

async function restartDatabase(traffic: Traffic): Promise<number | undefined> {
  const database = required('DATABASE');
  const watch = watchDatabase();
  try {
    const before = await pollUntil(async () => watch.state(), (state) => /^\d/.test(state), { timeoutMs: 15_000 });
    if (!/^\d/.test(before)) throw new Error('The database could not be read from the cluster');
    if (required('TARGET') === 'academy') {
      await run('aws', ['rds', 'reboot-db-instance', '--db-instance-identifier', database, '--region', required('AWS_REGION'), '--query', 'DBInstance.DBInstanceStatus', '--output', 'text']);
    } else {
      await run('docker', ['stop', database]);
      await sleep(KIND_DOWN_MS);
      await run('docker', ['start', database]);
    }
    const isBack = (state: string) => /^\d/.test(state) && state !== before;
    const state = await pollUntil(async () => watch.state(), isBack, { timeoutMs: DATABASE_TIMEOUT_MS });
    return isBack(state) ? traffic.now() : undefined;
  } finally {
    watch.stop();
  }
}

/** The state when nothing is on its way, and nobody has an order to pay, which would be cancelled in the middle of the step. */
function quietState(source: Source, timeoutMs: number): Promise<Snapshot> {
  let toldAt = 0;
  return snapshotAtRest(source, {
    timeoutMs,
    alsoPending: ({ orders }) => {
      const open = orders.filter(({ status }) => status === 'CREATED').length;
      return open > 0 ? [`${open} orders are not paid: they are cancelled 15 minutes after their creation`] : [];
    },
    onWait: (work) => {
      if (Date.now() - toldAt < 20_000) return;
      toldAt = Date.now();
      log(`Waiting: ${work.at(-1)}${work.length > 1 ? `, and ${work.length - 1} more` : ''}`);
    },
  });
}

/**
 * The scripts that run before this one in a cycle leave hundreds of orders that demo-customer never pays. The customer
 * cancels them, as anybody can, instead of waiting 15 minutes. An order of somebody else answers 404 and stays.
 */
async function cancelUnpaid(source: Source, token: string): Promise<void> {
  const open = (await source.read()).orders.filter(({ status }) => status === 'CREATED').map(({ id }) => id);
  if (open.length === 0) return;
  const answers = new Map<number, number>();
  // With the service at its usual load, and far from the limit of Kong
  for (let from = 0; from < open.length; from += 10) {
    const batch = open.slice(from, from + 10).map((id) =>
      sendJson('POST', `${required('BASE_URL')}/api/v1/orders/${id}/cancellation`, { Authorization: `Bearer ${token}` }, { reason: 'Left by another test' }),
    );
    for (const { status } of await Promise.all(batch)) answers.set(status, (answers.get(status) ?? 0) + 1);
    await sleep(250);
  }
  log(`${open.length} orders were not paid. Cancellations by answer: ${[...answers].map(([status, count]) => `${status} x${count}`).join(', ')}`);
}

async function doStep(kind: StepKind, probes: Probe[], tokens: Tokens, source: Source): Promise<Step> {
  const before = await quietState(source, QUIET_TIMEOUT_MS);
  const restartsBefore = await restartsOf();
  log(`${kind}: ${before.orders.length} orders before it`);
  const traffic = new Traffic(probes, tokens, kind === 'database');
  let startedAt: number;
  let readyAt: number | undefined;
  traffic.start();
  try {
    await sleep(BEFORE_MS);
    startedAt = traffic.now();
    readyAt = kind === 'database' ? await restartDatabase(traffic) : await replaceInventory(kind, traffic);
    log(readyAt === undefined ? 'It did not come back' : `Back after ${((readyAt - startedAt) / 1000).toFixed(1)} s`);
    await traffic.settle(readyAt ?? traffic.now());
  } finally {
    await traffic.stop();
  }
  const endedAt = traffic.now();
  const { created, failures } = traffic.shop;
  log(`${created.length} orders, and ${traffic.samples.filter(({ outcome }) => outcome !== 'ok').length} of ${traffic.samples.length} requests failed`);

  const step = { kind, startedAt, readyAt, endedAt, samples: traffic.samples, created: created.length };
  const restartsAfter = await restartsOf();
  const restarted = [...restartsBefore].filter(([pod, count]) => !(kind !== 'database' && pod.startsWith('inventory-service-')) && restartsAfter.get(pod) !== count).map(([pod]) => pod);
  try {
    const now = await quietState(source, REST_TIMEOUT_MS);
    return { ...step, restarted, consistency: [...failures, ...problemsSince(before, now, created)], proofs: prove(before, now, created) };
  } catch (error) {
    return { ...step, restarted, consistency: [...failures, error instanceof Error ? error.message : String(error)], proofs: [] };
  }
}

async function main(): Promise<number> {
  const isDatabase = required('ONLY') === 'database';
  const tokens: Tokens = {
    customer: await signIn(required('PROD_LOAD_CUSTOMER_USERNAME'), required('PROD_LOAD_CUSTOMER_PASSWORD')),
    owner: await signIn(required('PROD_LOAD_OWNER_USERNAME'), required('PROD_LOAD_OWNER_PASSWORD')),
  };
  const source = clusterSource(required('PSQL_POD'), Number(required('KAFKA_PORT')));
  // Before the first reading, and never again
  await fillStock(tokens.owner);
  await cancelUnpaid(source, tokens.customer);
  const probes = await probesOf(isDatabase, tokens);

  const steps: Step[] = [];
  for (const kind of isDatabase ? (['database'] as const) : (['rollout', 'delete'] as const)) steps.push(await doStep(kind, probes, tokens, source));

  const verdict = evaluate(steps);
  console.log(`\n${verdict.markdown}`);
  const directory = required('REPORT_DIR');
  writeFileSync(join(directory, 'purchase-recovery.md'), `${verdict.markdown}\n`);
  const failures = steps.map(({ kind, samples }) => ({ kind, failures: samples.filter(({ outcome }) => outcome !== 'ok') }));
  writeFileSync(join(directory, 'purchase-recovery.json'), JSON.stringify({ outcome: verdict.outcome, problems: verdict.problems, steps: steps.map((step) => ({ ...step, samples: step.samples.length })), failures }, null, 2));
  return { passed: 0, failed: 1, invalid: 2 }[verdict.outcome];
}

setInterval(() => {
  if (existsSync(join(required('REPORT_DIR'), 'running'))) return;
  log('Interrupted');
  process.exit(1);
}, 250).unref();

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
