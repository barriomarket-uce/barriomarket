import { randomUUID } from 'node:crypto';
import { SchemaRegistry } from '@kafkajs/confluent-schema-registry';
import kafkajs, { type Consumer, type IHeaders } from 'kafkajs';
import createSnappyCodec from 'kafkajs-snappy';

// fleet-dispatch-engine produces with franz-go, whose default batch compression is Snappy;
// kafkajs only ships gzip, so the consumer crashes on those batches without this codec.
// kafkajs is CommonJS: its runtime values come from the default export.
const { CompressionCodecs, CompressionTypes, Kafka, logLevel } = kafkajs;
CompressionCodecs[CompressionTypes.Snappy] = createSnappyCodec;

/** A Kafka record decoded from Avro (Confluent wire format, schema from the registry). */
export interface CollectedEvent {
  topic: string;
  partition: number;
  offset: number;
  key: string | undefined;
  eventType: string | undefined;
  /** Every header of the record as text (eventId, eventType, tenantId, orderId, correlationId, causationId...). */
  headers: Record<string, string>;
  value: Record<string, unknown>;
  receivedAt: number;
}

export interface CollectorOptions {
  brokers: string[];
  schemaRegistryUrl: string;
  topics: string[];
  /** "end": only records produced after start() (default); "beginning": the whole topic. */
  from?: 'end' | 'beginning';
}

/** Reads a header value as text; Kafka headers may hold a Buffer, a string or a list. */
export function headerText(headers: IHeaders | undefined, name: string): string | undefined {
  const raw = headers?.[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : value.toString('utf8');
}

/** Reads every header of a record as text. */
export function headersText(headers: IHeaders | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of Object.keys(headers ?? {})) {
    const value = headerText(headers, name);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/**
 * Collects and decodes the records of some topics from a fixed starting point. Each instance uses
 * its own consumer group (records carry the eventType header of both outbox relays); with from = "end" it seeks every partition to the offset it had when
 * start() was called, so a test only sees what happened after it began.
 */
export class EventCollector {
  private readonly collected: CollectedEvent[] = [];
  private readonly waiters = new Set<() => void>();
  private failure: Error | undefined;

  private constructor(private readonly consumer: Consumer) {}

  static async start(options: CollectorOptions): Promise<EventCollector> {
    const kafka = new Kafka({ clientId: 'bm-e2e-tests', brokers: options.brokers, logLevel: logLevel.NOTHING });
    const registry = new SchemaRegistry({ host: options.schemaRegistryUrl });
    const admin = kafka.admin();
    await admin.connect();
    const starts = new Map<string, number>();
    try {
      for (const topic of options.topics) {
        for (const entry of await admin.fetchTopicOffsets(topic)) {
          starts.set(`${topic}:${entry.partition}`, options.from === 'beginning' ? Number(entry.low) : Number(entry.high));
        }
      }
    } finally {
      await admin.disconnect();
    }

    const consumer = kafka.consumer({ groupId: `bm-e2e-${randomUUID()}`, sessionTimeout: 10_000 });
    const collector = new EventCollector(consumer);
    consumer.on(consumer.events.CRASH, (event) => {
      collector.fail(event.payload.error);
    });
    await consumer.connect();
    await consumer.subscribe({ topics: options.topics, fromBeginning: true });
    await consumer.run({
      autoCommit: false,
      eachMessage: async ({ topic, partition, message }) => {
        const offset = Number(message.offset);
        if (offset < (starts.get(`${topic}:${partition}`) ?? 0) || !message.value) return;
        try {
          const value = (await registry.decode(message.value)) as Record<string, unknown>;
          collector.push({
            topic,
            partition,
            offset,
            key: message.key?.toString('utf8'),
            eventType: headerText(message.headers, 'eventType'),
            headers: headersText(message.headers),
            value,
            receivedAt: Date.now(),
          });
        } catch (error) {
          collector.fail(error instanceof Error ? error : new Error(String(error)));
        }
      },
    });
    for (const [topicPartition, offset] of starts) {
      const separator = topicPartition.lastIndexOf(':');
      consumer.seek({
        topic: topicPartition.slice(0, separator),
        partition: Number(topicPartition.slice(separator + 1)),
        offset: String(offset),
      });
    }
    return collector;
  }

  /** Snapshot of the decoded records, in arrival order. */
  events(): CollectedEvent[] {
    return [...this.collected];
  }

  /** Records whose value has the given orderId. */
  eventsForOrder(orderId: string): CollectedEvent[] {
    return this.collected.filter((event) => event.value['orderId'] === orderId);
  }

  /** Resolves with the first record matching the predicate, or rejects after timeoutMs. */
  async waitFor(predicate: (event: CollectedEvent) => boolean, timeoutMs: number, description = 'event'): Promise<CollectedEvent> {
    const found = await this.waitUntil(() => this.collected.find(predicate), timeoutMs);
    if (!found) throw new Error(`timed out after ${timeoutMs} ms waiting for ${description}`);
    return found;
  }

  /** Resolves when the condition returns a value, or with undefined after timeoutMs. */
  async waitUntil<T>(condition: () => T | undefined, timeoutMs: number): Promise<T | undefined> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.failure) throw this.failure;
      const result = condition();
      if (result !== undefined) return result;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return undefined;
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          this.waiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, Math.min(remaining, 250));
        this.waiters.add(wake);
      });
    }
  }

  async stop(): Promise<void> {
    await this.consumer.disconnect();
  }

  private push(event: CollectedEvent): void {
    this.collected.push(event);
    for (const wake of this.waiters) wake();
  }

  private fail(error: Error): void {
    this.failure ??= error;
    for (const wake of this.waiters) wake();
  }
}
