import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { customer, staff } from './order-client.js';
import { liveLatencies, TrackingClient, type ReceivedMessage } from './tracking-client.js';

let server: Server | undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const started = createServer(handler as never);
  server = started;
  await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(started.address() as AddressInfo).port}`;
}

describe('TrackingClient', () => {
  it('asks for a ticket with the identity headers', async () => {
    const seen: Record<string, unknown> = {};
    const url = await listen(((req: { method: string; url: string; headers: object }, res: import('node:http').ServerResponse) => {
      Object.assign(seen, { method: req.method, url: req.url, ...req.headers });
      res.writeHead(201, { 'content-type': 'application/json' }).end('{"ticket":"abc","expiresAt":"2026-12-26T12:00:30Z"}');
    }) as never);
    const response = await new TrackingClient(url, 't-1').ticket('o-1', customer('c-1'));
    expect(response.status).toBe(201);
    expect(response.body?.ticket).toBe('abc');
    expect(seen).toMatchObject({
      method: 'POST',
      url: '/api/v1/tracking/orders/o-1/tickets',
      'x-user-id': 'c-1',
      'x-user-groups': 'CUSTOMER',
    });
    expect(seen, 'a customer has no tenant').not.toHaveProperty('x-tenant-id');
  });

  it('reads the route of an order with the identity headers', async () => {
    const seen: Record<string, unknown> = {};
    const url = await listen(((req: { method: string; url: string; headers: object }, res: import('node:http').ServerResponse) => {
      Object.assign(seen, { method: req.method, url: req.url, ...req.headers });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"points":[{"lat":1,"lon":2,"ts":3}],"nextAfter":null}');
    }) as never);
    const response = await new TrackingClient(url, 't-1').track('o-1', staff('s-1'));
    expect(response.body).toEqual({ points: [{ lat: 1, lon: 2, ts: 3 }], nextAfter: null });
    expect(seen).toMatchObject({ method: 'GET', url: '/api/v1/tracking/orders/o-1/track', 'x-tenant-id': 't-1', 'x-user-id': 's-1', 'x-user-groups': 'TENANT_STAFF' });
  });

  it('sends the access token through Kong, and reads every page of the route', async () => {
    const seen: { url?: string; authorization?: string; tenant?: unknown }[] = [];
    const url = await listen(((req: { url: string; headers: Record<string, string> }, res: import('node:http').ServerResponse) => {
      seen.push({ url: req.url, authorization: req.headers['authorization'], tenant: req.headers['x-tenant-id'] });
      const page = req.url.endsWith('after=2') ? { points: [{ ts: 3 }], nextAfter: null } : { points: [{ ts: 1 }, { ts: 2 }], nextAfter: 2 };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(page));
    }) as never);
    expect(await new TrackingClient(url, { accessToken: 'abc' }).routeTimes('o-1')).toEqual([1, 2, 3]);
    expect(seen).toEqual([
      { url: '/api/v1/tracking/orders/o-1/track', authorization: 'Bearer abc', tenant: undefined },
      { url: '/api/v1/tracking/orders/o-1/track?after=2', authorization: 'Bearer abc', tenant: undefined },
    ]);
  });

  it('needs the identity of the user without Kong', async () => {
    await expect(new TrackingClient('http://127.0.0.1:1', 't-1').ticket('o-1')).rejects.toThrow('identity');
  });

  it('reports the status of a refused handshake, sending the ticket only as a subprotocol', async () => {
    let protocols = '';
    let path = '';
    const url = await listen(((req: { url: string; headers: Record<string, string> }, res: import('node:http').ServerResponse) => {
      protocols = req.headers['sec-websocket-protocol'] ?? '';
      path = req.url;
      res.writeHead(401).end();
    }) as never);
    const client = new TrackingClient(url, 't-1');
    expect(await client.handshakeStatus('abc')).toBe(401);
    expect(protocols).toBe('bm.tracking.v1, abc');
    expect(path).toBe('/ws/v1/tracking');
    await expect(client.connect('abc')).rejects.toThrow('did not open');
  });
});

describe('liveLatencies', () => {
  it('leaves out the first position and the end', () => {
    const at = (type: 'position' | 'ended', ts: number | undefined, receivedAt: number): ReceivedMessage => ({
      message: { type, orderId: 'o', tripId: 't', ts },
      receivedAt,
    });
    expect(liveLatencies([at('position', 100, 900), at('position', 1000, 1040), at('position', 2000, 2015), at('ended', undefined, 2100)])).toEqual([40, 15]);
    expect(liveLatencies([])).toEqual([]);
  });
});
