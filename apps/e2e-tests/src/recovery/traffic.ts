// Constant traffic through Kong for the pod recovery test. Every answer is checked by its content: a pod that
// takes the address of another one could answer 200 with something else.
import type { DispatchArea } from '../lib/config.js';
import type { GeoPoint } from '../lib/geo.js';
import { idempotencyHeader } from '../lib/order-client.js';
import { PROBES, RATES, type Probe, type Reconciliation, type Sample } from './evaluate.js';

const TIMEOUT_MS = 5000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Of the orders that the test makes before the traffic. */
export const SETUP_INDEX = 0;

/** Every order goes to another point, some 11 cm away: it tells the orders apart, also the ones without an answer. */
export const dropOffOf = ({ centerLat, centerLon }: DispatchArea, index: number): GeoPoint => ({ lat: centerLat + index * 1e-6, lon: centerLon });
export const dropOffKey = ({ lat }: GeoPoint): string => lat.toFixed(6);

export interface Target {
  baseUrl: string;
  customerToken: string;
  /** Orders that order-query-service already has. */
  pool: string[];
  /** A delivered order, with its route. */
  trackedOrder: string;
  /** Kong is behind a port-forward: without an HTTP answer, the tunnel failed and not a service. */
  tunnel: boolean;
  /** Body of a new order, delivered at the point of this index. */
  newOrder(index: number): unknown;
}

export interface Answer {
  status: number;
  contentType: string;
  location: string | null;
  text: string;
}

function json(answer: Answer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.text);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Whether the answer is the one of the right service, for that request. */
export function isExpected(probe: Probe, answer: Answer, orderId = ''): boolean {
  if (probe === 'web') {
    return answer.status === 200 && answer.contentType.startsWith('text/html') && answer.text.includes('<title>Iniciar sesión · BarrioMarket');
  }
  const body = json(answer);
  if (probe === 'create') {
    const id = body['orderId'];
    return answer.status === 201 && typeof id === 'string' && UUID.test(id) && (answer.location ?? '').endsWith(`/api/v1/orders/${id}`);
  }
  if (answer.status !== 200 || body['orderId'] !== orderId) return false;
  return probe === 'read' ? typeof body['status'] === 'string' && Array.isArray(body['lines']) : Array.isArray(body['points']) && body['points'].length > 0;
}

/**
 * A 2xx that is not the expected one, or a 404 or 405, comes from another service: the requests are always for
 * something that exists, so the right one never gives them. Any other status is an error of its own.
 */
export function classify(probe: Probe, answer: Answer, orderId = ''): Pick<Sample, 'outcome' | 'detail'> {
  const detail = String(answer.status);
  if (isExpected(probe, answer, orderId)) return { outcome: 'ok', detail };
  const isWrong = (answer.status >= 200 && answer.status < 300) || answer.status === 404 || answer.status === 405;
  return { outcome: isWrong ? 'wrong' : 'error', detail };
}

export class Traffic {
  readonly samples: Sample[] = [];
  /** Point of every order sent, with the id of its 201. */
  readonly orders = new Map<string, string | undefined>();
  private readonly startedAt = performance.now();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly pending = new Set<Promise<void>>();
  private next = SETUP_INDEX + 1;

  constructor(private readonly target: Target) {}

  now(): number {
    return performance.now() - this.startedAt;
  }

  start(): void {
    for (const probe of PROBES) {
      this.timers.push(
        setInterval(() => {
          const request = this.send(probe).finally(() => this.pending.delete(request));
          this.pending.add(request);
        }, 1000 / RATES[probe]),
      );
    }
  }

  /** Stops sending, and waits for the answers that are missing. */
  async stop(): Promise<void> {
    this.timers.forEach(clearInterval);
    await Promise.all(this.pending);
  }

  /** Milliseconds since the last request that failed. */
  cleanFor(since: number): number {
    const last = this.samples.filter(({ outcome, sentAt }) => outcome !== 'ok' && sentAt >= since).at(-1);
    return this.now() - (last?.sentAt ?? since);
  }

  private async send(probe: Probe): Promise<void> {
    const { baseUrl, customerToken, pool, trackedOrder } = this.target;
    const sentAt = this.now();
    const index = this.next++;
    const orderId = probe === 'track' ? trackedOrder : (pool[index % pool.length] ?? '');
    const order = probe === 'create' ? this.target.newOrder(index) : undefined;
    const dropOff = order === undefined ? '' : dropOffKey((order as { deliveryAddress: GeoPoint }).deliveryAddress);
    const path = {
      web: '/login',
      read: `/api/v1/orders/${orderId}`,
      create: '/api/v1/orders',
      track: `/api/v1/tracking/orders/${orderId}/track`,
    }[probe];
    const headers: Record<string, string> = probe === 'web' ? {} : { Authorization: `Bearer ${customerToken}` };
    if (probe === 'create') {
      Object.assign(headers, { 'Content-Type': 'application/json' }, idempotencyHeader());
      this.orders.set(dropOff, undefined);
    }
    let result: Pick<Sample, 'outcome' | 'detail'>;
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method: probe === 'create' ? 'POST' : 'GET',
        headers,
        body: order === undefined ? undefined : JSON.stringify(order),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const answer: Answer = {
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
        location: response.headers.get('location'),
        text: await response.text(),
      };
      result = classify(probe, answer, orderId);
      if (probe === 'create' && result.outcome === 'ok') this.orders.set(dropOff, String(json(answer)['orderId']));
    } catch (error) {
      result = networkFailure(error, this.target.tunnel);
    }
    this.samples.push({ probe, sentAt, ...result });
  }
}

/** A timeout is always an error of the service: the tunnel took the request. */
export function networkFailure(error: unknown, tunnel: boolean): Pick<Sample, 'outcome' | 'detail'> {
  if (error instanceof Error && error.name === 'TimeoutError') return { outcome: 'error', detail: 'timeout' };
  const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined;
  return { outcome: tunnel ? 'tunnel' : 'error', detail: cause?.code ?? 'network' };
}

/** Compares what was sent with what the API lists. listed: point and id of each order of the run. */
export function reconcile(sent: ReadonlyMap<string, string | undefined>, listed: readonly { dropOff: string; orderId: string }[]): Reconciliation {
  const found = new Map<string, string[]>();
  for (const { dropOff, orderId } of listed) found.set(dropOff, [...(found.get(dropOff) ?? []), orderId]);
  const result: Reconciliation = { accepted: 0, lost: [], duplicated: [], ambiguousCreated: 0, ambiguousAbsent: 0 };
  for (const [dropOff, id] of sent) {
    const ids = found.get(dropOff) ?? [];
    if (ids.length > 1 || (id !== undefined && ids.length === 1 && ids[0] !== id)) result.duplicated.push(dropOff);
    if (id === undefined) {
      if (ids.length > 0) result.ambiguousCreated += 1;
      else result.ambiguousAbsent += 1;
    } else {
      result.accepted += 1;
      if (ids.length === 0) result.lost.push(dropOff);
    }
  }
  return result;
}
