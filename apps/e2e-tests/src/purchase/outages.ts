// The four outages of a purchase, in Docker Compose (BM-62): with orders in progress, kills one service, keeps the
// customers buying, starts it again and demands that stock, money and orders agree and that no event was skipped.
//   COMPOSE="docker compose -p <project> -f ..." npx tsx src/purchase/outages.ts [service...]
// It acts on the containers of COMPOSE: never on a stack that somebody uses. Exit code: 0 or 1.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadConfig } from '../lib/config.js';
import { required, signInAt } from '../lib/gateway-session.js';
import { sleep } from '../lib/gateway-orders.js';
import { findProblems, summary, type Snapshot } from './consistency.js';
import { Shop } from './shop.js';
import { composeSource, snapshotAtRest } from './snapshot.js';

const GATEWAY = process.env['GATEWAY_URL'] ?? 'http://localhost:8088';
const SERVICES = ['inventory-service', 'payment-service', 'order-command-service', 'apicurio'];
const BEFORE_MS = 8_000;
const DOWN_MS = 15_000;
const AFTER_MS = 8_000;
/** Where the skipped events are counted */
const METRICS = ['http://localhost:8081', 'http://localhost:8089', 'http://localhost:8090'];

const run = promisify(execFile);
const log = (text: string) => console.log(`[outages] ${new Date().toTimeString().slice(0, 8)} ${text}`);

async function compose(...args: string[]): Promise<void> {
  const [program = '', ...options] = required('COMPOSE').split(/\s+/);
  await run(program, [...options, ...args], { cwd: new URL('../../../../', import.meta.url), maxBuffer: 16 * 1024 * 1024 });
}

async function skippedEvents(): Promise<number> {
  const pages = await Promise.all(METRICS.map(async (url) => (await fetch(`${url}/actuator/prometheus`)).text()));
  const lines = pages.map((page) => page.split('\n').filter((line) => /^\w+_events_skipped_total\{/.test(line)));
  if (lines.some((found) => found.length === 0)) throw new Error('A service does not count the events that it skips');
  return lines.flat().reduce((sum, line) => sum + Number(line.split(' ').at(-1)), 0);
}

async function outageOf(service: string, tokens: { customer: string; merchant: string }, baseline: Snapshot, brokers: string[]): Promise<string[]> {
  const shop = new Shop({ gateway: GATEWAY, tokens });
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

  const now = await snapshotAtRest(composeSource(brokers), { timeoutMs: 120_000 });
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
  const tokens = { customer: await signInAt(GATEWAY, 'demo-customer'), merchant: await signInAt(GATEWAY, 'demo-staff') };
  const baseline = await snapshotAtRest(composeSource(brokers));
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
