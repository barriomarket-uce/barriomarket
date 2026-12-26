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

/** Client of tracking-service: the ticket with the identity headers Kong would set, and the WebSocket. */
export class TrackingClient {
  constructor(
    private readonly baseUrl: string,
    private readonly tenantId: string,
  ) {}

  async ticket(orderId: string, as: Identity): Promise<ApiResponse<TrackingTicket>> {
    return sendJson<TrackingTicket>('POST', `${this.baseUrl}/api/v1/tracking/orders/${encodeURIComponent(orderId)}/tickets`, {
      'X-Tenant-Id': this.tenantId,
      'X-User-Id': as.userId,
      'X-User-Groups': as.groups.join(','),
    });
  }

  async track(orderId: string, as: Identity): Promise<ApiResponse<Track>> {
    return sendJson<Track>('GET', `${this.baseUrl}/api/v1/tracking/orders/${encodeURIComponent(orderId)}/track`, {
      'X-Tenant-Id': this.tenantId,
      'X-User-Id': as.userId,
      'X-User-Groups': as.groups.join(','),
    });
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
