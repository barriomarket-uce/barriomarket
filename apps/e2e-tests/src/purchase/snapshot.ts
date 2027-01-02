// Reads the three schemas of a purchase at one moment, and what Kafka has still to deliver. Only for tests. By default, in
// the PostgreSQL and the Kafka of Docker Compose, which the cluster of deploy/kind uses too; with clusterSource, in a
// cluster where neither can be reached from this computer (scripts/academy/purchase-recovery.sh).
import { execFile } from 'node:child_process';
import { connect } from 'node:net';
import { promisify } from 'node:util';
import kafkajs, { type KafkaConfig } from 'kafkajs';
import { kubectl } from '../lib/kube.js';
import { pollUntil } from '../lib/order-query-client.js';
import { pendingWork, type Snapshot } from './consistency.js';

const run = promisify(execFile);
/** The groups that move an order, its stock or its payment, with the topic of each one. */
const GROUPS = [
  ['payment-service-orders', 'order-events'],
  ['inventory-service-orders', 'order-events'],
  ['order-command-service-payments', 'payment-events'],
] as const;

const list = (columns: string, from: string) => `(SELECT coalesce(json_agg(t), '[]') FROM (SELECT ${columns} FROM ${from}) t)`;
/** One statement, so every part is of the same moment. */
const QUERY = `SELECT json_build_object(
  'orders', ${list(`id, tenant_id AS tenant, status, payment_reference AS payment, (status = 'CREATED' AND payment_due_at <= clock_timestamp()) AS overdue`, 'order_write.orders')},
  'reservations', ${list(
    `r.order_id AS "order", r.tenant_id AS tenant, r.status, (r.status = 'RESERVED' AND r.expires_at <= clock_timestamp()) AS overdue,
     (SELECT coalesce(json_agg(json_build_object('sku', l.sku, 'quantity', l.quantity)), '[]') FROM inventory.reservation_lines l WHERE l.order_id = r.order_id) AS lines`,
    'inventory.reservations r',
  )},
  'stock', ${list('tenant_id AS tenant, sku, on_hand AS "onHand", reserved', 'inventory.stock')},
  'payments', ${list('payment_id AS id, order_id AS "order", status', 'payment.payments')},
  'charges', ${list(`idempotency_key AS payment, status = 'APPROVED' AS approved, refunded_at IS NOT NULL AS refunded`, 'payment.simulated_gateway_charges')},
  'unpublished', json_build_object(
    'order-command-service', (SELECT count(*) FROM order_write.outbox_events WHERE published_at IS NULL),
    'inventory-service', (SELECT count(*) FROM inventory.outbox_events WHERE published_at IS NULL),
    'payment-service', (SELECT count(*) FROM payment.outbox_events WHERE published_at IS NULL)))`;
const MAX_OUTPUT = 512 * 1024 * 1024;

export interface Source {
  read(): Promise<Snapshot>;
  kafka: Pick<KafkaConfig, 'brokers' | 'socketFactory'>;
}

async function docker(...args: string[]): Promise<string> {
  return (await run('docker', args, { maxBuffer: MAX_OUTPUT })).stdout.trim();
}

/** The port of PostgreSQL in this computer, as docker-compose.yml reads it. */
const PORT = process.env['POSTGRES_PORT'] || '5432';

/** The container of PostgreSQL: the one that has that port. */
async function postgres(): Promise<string> {
  const containers = (await docker('ps', '--quiet', '--filter', `publish=${PORT}`)).split(/\s+/).filter(Boolean);
  if (containers.length !== 1 || !containers[0]) throw new Error(`PostgreSQL of Docker Compose is not running on the port ${PORT}`);
  return containers[0];
}

export const composeSource = (brokers: string[]): Source => ({
  kafka: { brokers },
  read: async () => JSON.parse(await docker('exec', await postgres(), 'psql', '-U', 'bm_admin', '-d', 'barriomarket', '-tAX', '-c', QUERY)) as Snapshot,
});

/**
 * pod: one of the namespace bm-apps with psql and the read-only user of the backups. kafkaPort: a port-forward to the only
 * broker. Kafka answers with its name inside the cluster, so every connection goes to the port-forward instead.
 */
export const clusterSource = (pod: string, kafkaPort: number): Source => ({
  kafka: {
    brokers: [`localhost:${kafkaPort}`],
    socketFactory: ({ onConnect }) => connect({ host: 'localhost', port: kafkaPort }, onConnect),
  },
  read: async () => {
    const read = async () => JSON.parse(await kubectl('-n', 'bm-apps', 'exec', pod, '--', 'psql', '-tAX', '-c', QUERY)) as Snapshot;
    // kubectl exec can cut a long output
    return read().catch(read);
  },
});

/** Events of Kafka that a group has not handled. */
async function unread(kafka: Source['kafka']): Promise<string[]> {
  const admin = new kafkajs.Kafka({ clientId: 'consistency', ...kafka, logLevel: kafkajs.logLevel.ERROR }).admin();
  await admin.connect();
  try {
    const lags = await Promise.all(
      GROUPS.map(async ([groupId, topic]) => {
        const [ends, [committed]] = await Promise.all([admin.fetchTopicOffsets(topic), admin.fetchOffsets({ groupId, topics: [topic] })]);
        // Without a committed offset, -1: everything that the partition has is to be read
        const read = new Map(committed?.partitions.map(({ partition, offset }) => [partition, Number(offset)]));
        const lag = ends.reduce((sum, { partition, high, low }) => sum + Number(high) - Math.max(read.get(partition) ?? 0, Number(low)), 0);
        return lag > 0 ? [`${groupId} has ${lag} events to read`] : [];
      }),
    );
    return lags.flat();
  } finally {
    await admin.disconnect();
  }
}

export interface RestOptions {
  timeoutMs?: number;
  intervalMs?: number;
  /** Other work that has to end first. */
  alsoPending?: (now: Snapshot) => string[];
  /** Called each time that something is still on its way. */
  onWait?: (work: string[]) => void;
}

/** The state once nothing is on its way, twice in a row. Fails if that does not happen in time. */
export async function snapshotAtRest(source: Source, { timeoutMs = 90_000, intervalMs = 1_000, alsoPending = () => [], onWait }: RestOptions = {}): Promise<Snapshot> {
  let calm = 0;
  let last: Snapshot | undefined;
  const pending = await pollUntil(
    async () => {
      // Kafka first: an event that is read after this has already changed the rows
      const lag = await unread(source.kafka);
      last = await source.read();
      const work = [...lag, ...pendingWork(last), ...alsoPending(last)];
      calm = work.length === 0 ? calm + 1 : 0;
      if (work.length > 0) onWait?.(work);
      return work;
    },
    () => calm >= 2,
    { timeoutMs, intervalMs },
  );
  if (calm < 2 || !last) throw new Error(`Not at rest after ${timeoutMs / 1000} s:\n${pending.slice(0, 20).join('\n')}`);
  return last;
}
