import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { sendJson, type ApiResponse } from './http.js';
import type { Identity } from './order-client.js';

export const TRACKING_SUBPROTOCOL = 'bm.tracking.v1';

export interface TrackingTicket {
  ticket?: string;
  expiresAt?: string;
  /** In the 409 answer: the current status of the order. */
  orderStatus?: string;
}

/** A page of the route of an order. */
export interface Track {
  orderId?: string;
  tripId?: string;
  /** The status of the order; in an error, the HTTP status. */
  status?: string | number;
  points?: { lat: number; lon: number; ts: number; speed?: number; heading?: number }[];
  nextAfter?: number | null;
}

/** Messages of libs/contracts/ws/tracking.schema.json. */
export interface TrackingMessage {
  type: 'position' | 'ended';
  orderId: string;
  tripId: string;
  lat?: number;
  lon?: number;
  ts?: number;
  speed?: number;
  heading?: number;
}

export interface ReceivedMessage {
  message: TrackingMessage;
  /** Clock of the test when the message arrived. */
  receivedAt: number;
}

export interface TrackingSession {
  protocol: string;
  messages: ReceivedMessage[];
  /** Resolves with the close code when the server ends the connection. */
  closed: Promise<number>;
  close(): void;
}

/**
 * Client of tracking-service: the ticket, the route and the WebSocket. Called directly, it sends the identity headers
 * that Kong would set, for a tenant and the user of each call. Through Kong, it sends the access token.
 */
export class TrackingClient {
  constructor(
    private readonly baseUrl: string,
    private readonly caller: string | { accessToken: string },
  ) {}

  private headers(as?: Identity): Record<string, string> {
    if (typeof this.caller !== 'string') return { Authorization: `Bearer ${this.caller.accessToken}` };
    if (as === undefined) throw new Error('Without Kong, the call needs the identity of the user');
    return { 'X-Tenant-Id': this.caller, 'X-User-Id': as.userId, 'X-User-Groups': as.groups.join(',') };
  }

  async ticket(orderId: string, as?: Identity): Promise<ApiResponse<TrackingTicket>> {
    return sendJson<TrackingTicket>('POST', `${this.baseUrl}/api/v1/tracking/orders/${encodeURIComponent(orderId)}/tickets`, this.headers(as));
  }

  /** A page of the route: the first one, or the one after a ts. */
  async track(orderId: string, as?: Identity, after?: number): Promise<ApiResponse<Track>> {
    const query = after === undefined ? '' : `?after=${after}`;
    return sendJson<Track>('GET', `${this.baseUrl}/api/v1/tracking/orders/${encodeURIComponent(orderId)}/track${query}`, this.headers(as));
  }

  /** The ts of every point of the route, page by page. */
  async routeTimes(orderId: string, as?: Identity): Promise<number[]> {
    const times: number[] = [];
    let after: number | undefined;
    do {
      const { status, body } = await this.track(orderId, as, after);
      if (status !== 200) throw new Error(`The route returned ${status}`);
      times.push(...(body?.points ?? []).map(({ ts }) => ts));
      after = body?.nextAfter ?? undefined;
    } while (after !== undefined);
    return times;
  }

  /** Opens the WebSocket as a browser does and keeps every message. */
  async connect(ticket: string): Promise<TrackingSession> {
    const socket = new WebSocket(`${this.baseUrl.replace(/^http/, 'ws')}/ws/v1/tracking`, [TRACKING_SUBPROTOCOL, ticket]);
    const messages: ReceivedMessage[] = [];
    socket.addEventListener('message', (event) => {
      messages.push({ message: JSON.parse(String(event.data)) as TrackingMessage, receivedAt: Date.now() });
    });
    const closed = new Promise<number>((resolve) => {
      socket.addEventListener('close', (event) => resolve(event.code));
    });
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve());
      socket.addEventListener('error', () => reject(new Error('the tracking WebSocket did not open')));
    });
    return { protocol: socket.protocol, messages, closed, close: () => socket.close() };
  }

  /** Status of a handshake. The WebSocket of Node does not tell why one was refused. */
  async handshakeStatus(ticket: string): Promise<number> {
    return new Promise((resolve, reject) => {
      const handshake = request(`${this.baseUrl}/ws/v1/tracking`, {
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
          'Sec-WebSocket-Protocol': `${TRACKING_SUBPROTOCOL}, ${ticket}`,
        },
      });
      handshake.on('response', (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
      handshake.on('upgrade', (response, socket) => {
        socket.destroy();
        resolve(response.statusCode ?? 0);
      });
      handshake.on('error', reject);
      handshake.end();
    });
  }
}

/** Milliseconds from the ts of each live position to its arrival. The first position may be a stored one. */
export function liveLatencies(messages: ReceivedMessage[]): number[] {
  return messages
    .filter(({ message }) => message.type === 'position')
    .slice(1)
    .map(({ message, receivedAt }) => receivedAt - (message.ts ?? Number.NaN));
}
