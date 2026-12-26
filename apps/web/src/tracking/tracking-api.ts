import type { ApiClient } from '../api/api-client';
import { parseTrackPoint, type TrackPoint } from './messages';
import { mergePoints } from './track';

const TIMEOUT_MS = 10_000;
const TICKET = /^[A-Za-z0-9_-]{43}$/;

/** The answer is not the one of the contract. It never says what came, because it could be a ticket. */
export class InvalidTrackingError extends Error {
  override name = 'InvalidTrackingError';
}

/** Tickets and routes of tracking-service, behind Kong (apps/tracking-service/openapi.yaml). */
export class TrackingApi {
  constructor(private readonly api: Pick<ApiClient, 'request' | 'webSocketUrl'>) {}

  /** Where the live positions are. The same for every order: the ticket says which one. */
  get liveUrl(): string {
    return this.api.webSocketUrl('/ws/v1/tracking');
  }

  /** Opens one WebSocket, within 30 s. It is a secret: it goes only to the WebSocket. */
  async ticket(orderId: string, signal: AbortSignal): Promise<string> {
    const { ticket } = await this.json(`/api/v1/tracking/orders/${orderId}/tickets`, signal, 'POST');
    if (typeof ticket !== 'string' || !TICKET.test(ticket)) throw new InvalidTrackingError('Not a ticket');
    return ticket;
  }

  /** The saved route, or what comes later than a moment, with all its pages. */
  async track(orderId: string, signal: AbortSignal, after?: number): Promise<readonly TrackPoint[]> {
    let points: readonly TrackPoint[] = [];
    let from = after;
    for (;;) {
      const query = from === undefined ? '' : `?${new URLSearchParams({ after: String(from) })}`;
      const page = await this.json(`/api/v1/tracking/orders/${orderId}/track${query}`, signal);
      if (!Array.isArray(page['points'])) throw new InvalidTrackingError('Not a route');
      points = mergePoints(points, page['points'].flatMap((point) => parseTrackPoint(point) ?? []));
      const next = page['nextAfter'];
      // It has to advance, or it would never end
      if (typeof next !== 'number' || next <= (from ?? -1)) return points;
      from = next;
    }
  }

  private async json(path: string, signal: AbortSignal, method = 'GET'): Promise<Record<string, unknown>> {
    const response = await this.api.request(path, { method, signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  }
}
