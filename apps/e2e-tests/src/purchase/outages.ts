// The four outages of a purchase, in Docker Compose (BM-62): with orders in progress, kills one service, keeps the
// customers buying, starts it again and demands that stock, money and orders agree and that no event was skipped.
//   COMPOSE="docker compose -p <project> -f ..." npx tsx src/purchase/outages.ts [service...]
// It acts on the containers of COMPOSE: never on a stack that somebody uses. Exit code: 0 or 1.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { DISPATCH_AREA, loadConfig } from '../lib/config.js';
import { required, signInAt } from '../lib/gateway-session.js';
import { randomPoint } from '../lib/geo.js';
import { sendJson, type ApiResponse, type ProblemDetail } from '../lib/http.js';
import { newOrderRequest } from '../lib/order-client.js';
import { cardOf, CARDS } from '../lib/payment-client.js';
import { LA_ESPIGA } from '../lib/stores.js';
import { findProblems, summary, type Snapshot } from './consistency.js';
import { snapshotAtRest } from './snapshot.js';

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
const SERVICES = ['inventory-service', 'payment-service', 'order-command-service', 'apicurio'];
const ORDERS_PER_SECOND = 4;
const BEFORE_MS = 8_000;
const DOWN_MS = 15_000;
const AFTER_MS = 8_000;
/** A customer repeats what failed for this long. */
const PATIENCE_MS = 120_000;
/** Where the skipped events are counted */
const METRICS = ['http://localhost:8081', 'http://localhost:8089', 'http://localhost:8090'];

const run = promisify(execFile);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const log = (text: string) => console.log(`[outages] ${new Date().toTimeString().slice(0, 8)} ${text}`);

async function compose(...args: string[]): Promise<void> {
  const [program = '', ...options] = required('COMPOSE').split(/\s+/);
  await run(program, [...options, ...args], { cwd: new URL('../../../../', import.meta.url), maxBuffer: 16 * 1024 * 1024 });
}

/** What each customer does with their order, in turns. */
type Ending = 'pays' | 'pays and cancels' | 'cancels' | 'pays and is rejected' | 'pays, and the answer is lost';
const ENDINGS: Ending[] = ['pays', 'pays and cancels', 'cancels', 'pays and is rejected', 'pays, and the answer is lost'];

class Shop {
  readonly created: string[] = [];
  readonly failures: string[] = [];
  readonly answers = new Map<string, number>();
  private readonly pending = new Set<Promise<void>>();
  private next = 0;

  constructor(private readonly tokens: Record<'demo-customer' | 'demo-staff', string>) {}

  /** Orders at a constant rate for that time. */
  async open(ms: number): Promise<void> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(1000 / ORDERS_PER_SECOND)) {
      const ending = ENDINGS[this.next++ % ENDINGS.length] ?? 'pays';
      const visit = this.buy(ending)
        .catch((error: unknown) => void this.failures.push(`${ending}: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => this.pending.delete(visit));
      this.pending.add(visit);
    }
  }

  async close(): Promise<void> {
    await Promise.all(this.pending);
  }

  private async buy(ending: Ending): Promise<void> {
    // The same key every time: however many requests it takes, it is one order
    const key = { 'Idempotency-Key': randomUUID() };
    const body = newOrderRequest(randomPoint(DISPATCH_AREA), LA_ESPIGA);
    const { body: order } = await this.insist<{ orderId: string }>('demo-customer', '/orders', [201], body, key);
    const orderId = order?.orderId ?? '';
    this.created.push(orderId);
    if (ending !== 'cancels') {
      const card = cardOf(ending === 'pays, and the answer is lost' ? CARDS.noAnswer : CARDS.approved);
      // 404 until the event arrives. 200: an attempt without an answer did charge
      await this.insist('demo-customer', '/payments', [200, 201, 202], { orderId, card });
    }
    const reason = { reason: 'Outage test' };
    if (ending === 'pays and cancels' || ending === 'cancels') await this.insist('demo-customer', `/orders/${orderId}/cancellation`, [204, 409], reason);
    // 409 while it is not PAID, and also when a rejection without an answer did reach the service
    if (ending === 'pays and is rejected') await this.insist('demo-staff', `/orders/${orderId}/rejection`, [204], reason, {}, () => this.isRejected(orderId));
  }

  private async isRejected(orderId: string): Promise<boolean> {
    const headers = { Authorization: `Bearer ${this.tokens['demo-customer']}` };
    const order = await sendJson<{ status: string }>('GET', `${GATEWAY}/api/v1/orders/${orderId}`, headers).catch(() => undefined);
    return order?.body?.status === 'REJECTED';
  }

  /** Repeats a request until it has one of these answers. */
  private async insist<T>(as: keyof typeof this.tokens, path: string, expected: number[], body: unknown, headers = {}, isDone?: () => Promise<boolean>): Promise<ApiResponse<T>> {
    let last = '';
    for (const end = Date.now() + PATIENCE_MS; Date.now() < end; await sleep(500)) {
      const url = `${GATEWAY}/api/v1${path}`;
      const response = await sendJson<T & ProblemDetail>('POST', url, { Authorization: `Bearer ${this.tokens[as]}`, ...headers }, body).catch(() => undefined);
      last = `${path.split('/').at(-1)} ${response ? `${response.status} ${response.body?.code ?? ''}` : 'without an answer'}`.trim();
      this.answers.set(last, (this.answers.get(last) ?? 0) + 1);
      if (response && (expected.includes(response.status) || (response.status === 409 && (await isDone?.())))) return response;
    }
    throw new Error(`no answer to go on in ${PATIENCE_MS / 1000} s, the last one was: ${last}`);
  }
}

async function skippedEvents(): Promise<number> {
  const pages = await Promise.all(METRICS.map(async (url) => (await fetch(`${url}/actuator/prometheus`)).text()));
  const lines = pages.map((page) => page.split('\n').filter((line) => /^\w+_events_skipped_total\{/.test(line)));
  if (lines.some((found) => found.length === 0)) throw new Error('A service does not count the events that it skips');
  return lines.flat().reduce((sum, line) => sum + Number(line.split(' ').at(-1)), 0);
}

async function outageOf(service: string, tokens: ConstructorParameters<typeof Shop>[0], baseline: Snapshot, brokers: string[]): Promise<string[]> {
  const shop = new Shop(tokens);
  const traffic = shop.open(BEFORE_MS + DOWN_MS + AFTER_MS);
  await sleep(BEFORE_MS);
  // Without time to finish anything
  await compose('kill', service);
  log(`${service} killed with ${shop.created.length} orders created`);
  await sleep(DOWN_MS);
  const startedAt = Date.now();
  await compose('up', '-d', '--no-deps', '--no-build', '--wait', '--wait-timeout', '180', service);
  log(`${service} is back after ${Math.round((Date.now() - startedAt) / 1000)} s more`);
  await traffic;
  await shop.close();

  const now = await snapshotAtRest({ brokers, timeoutMs: 120_000 });
  const known = new Set(now.orders.map(({ id }) => id));
  const problems = [
    ...shop.failures,
    ...shop.created.filter((id) => !known.has(id)).map((id) => `order ${id} was answered 201 and does not exist`),
    ...(new Set(shop.created).size === shop.created.length ? [] : ['two keys gave the same order']),
    ...findProblems(now, baseline),
  ];
  const skipped = await skippedEvents();
  if (skipped > 0) problems.push(`${skipped} events were skipped`);
  const own = new Set(shop.created);
  log(`${service}: ${shop.created.length} orders\n${summary({ ...now, orders: now.orders.filter(({ id }) => own.has(id)), reservations: now.reservations.filter(({ order }) => own.has(order)), payments: now.payments.filter(({ order }) => own.has(order)) })}`);
  console.log(`answers: ${[...shop.answers].sort().map(([answer, count]) => `${count} x ${answer}`).join(', ')}`);
  console.log(problems.length === 0 ? '[OK] Stock, money and orders agree, and no event was skipped.' : problems.slice(0, 30).join('\n'));
  return problems;
}

async function main(services: string[]): Promise<number> {
  const { kafkaBrokers: brokers } = loadConfig();
  const tokens = { 'demo-customer': await signInAt(GATEWAY, 'demo-customer'), 'demo-staff': await signInAt(GATEWAY, 'demo-staff') };
  const baseline = await snapshotAtRest({ brokers });
  let failed = 0;
  for (const service of services) if ((await outageOf(service, tokens, baseline, brokers)).length > 0) failed += 1;
  log(`${services.length - failed} of ${services.length} outages passed`);
  return failed === 0 ? 0 : 1;
}

main(process.argv.length > 2 ? process.argv.slice(2) : SERVICES).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
