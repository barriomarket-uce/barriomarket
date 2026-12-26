import { createClient } from '@redis/client';

/** What fleet-dispatch-engine keeps in Redis about the trip of a courier; null when it is not set. */
export interface CourierState {
  trip: string | null;
  load: string | null;
  /** Trip of the pending offer that reserves the courier. */
  lock: string | null;
}

/** The two reads this class needs from a Redis client. */
export interface RedisReader {
  hGet(key: string, field: string): Promise<string | null | undefined>;
  get(key: string): Promise<string | null>;
  close(): Promise<void>;
}

/** Reads the courier keys of fleet-dispatch-engine (Redis keys in its README). It never writes. */
export class CourierStateReader {
  constructor(private readonly redis: RedisReader) {}

  static async connect(url: string): Promise<CourierStateReader> {
    const client = createClient({ url, socket: { reconnectStrategy: false } });
    // Without a listener, a lost connection would end the process; the pending read fails anyway.
    client.on('error', () => undefined);
    await client.connect();
    return new CourierStateReader({
      hGet: async (key, field) => client.hGet(key, field),
      get: async (key) => client.get(key),
      close: async () => {
        await client.close();
      },
    });
  }

  async read(courierId: string): Promise<CourierState> {
    const courier = `fleet:courier:${courierId}`;
    const [trip, load, lock] = await Promise.all([
      this.redis.hGet(courier, 'trip'),
      this.redis.hGet(courier, 'load'),
      this.redis.get(`fleet:lock:courier:${courierId}`),
    ]);
    return { trip: trip ?? null, load: load ?? null, lock };
  }

  async close(): Promise<void> {
    await this.redis.close();
  }
}
