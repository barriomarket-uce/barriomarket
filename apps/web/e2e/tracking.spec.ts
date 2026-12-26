import type { Page, WebSocketRoute } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { cancelButton, courierMarker, isPhone, NEXT_READ, openStore } from './customer';
import { expect, test, TILES } from './fixtures';

/*
 * The delivery with an order, tickets and positions of this file, so that each case happens when the test wants.
 * The user, the page and its security headers are the real ones. live.spec.ts has the whole system.
 */
const ID = '5f0e7a10-0000-4000-8000-000000000048';
const STORE = { lat: -0.1822, lon: -78.4702 };
const HOME = { lat: -0.1815, lon: -78.4655 };
const T0 = Date.parse('2026-12-26T17:40:00Z');
/** Where the courier is after each second, along a straight line from the store: 60 s in total */
const at = (second: number) => ({
  lat: STORE.lat + ((HOME.lat - STORE.lat) * second) / 60,
  lon: STORE.lon + ((HOME.lon - STORE.lon) * second) / 60,
  ts: T0 + second * 1_000,
});

interface Delivery {
  order: Record<string, unknown>;
  /** What GET /track gives */
  saved: ReturnType<typeof at>[];
  tickets: string[];
  sockets: WebSocketRoute[];
  /** Everything that the page sent through a WebSocket: always nothing */
  sent: unknown[];
  position: (second: number) => void;
  ends: () => void;
}

async function deliver(page: Page, changes: Record<string, unknown> = {}): Promise<Delivery> {
  const last = () => {
    const socket = delivery.sockets.at(-1);
    if (!socket) throw new Error('The page has not connected');
    return socket;
  };
  const delivery: Delivery = {
    order: {
      orderId: ID,
      status: 'IN_TRANSIT',
      orderVersion: 5,
      currency: 'USD',
      lines: [{ productId: 'SKU-PAN-YUCA', name: 'Pan de yuca', quantity: 2, unitPrice: '0.35' }],
      deliveryFee: '0.90',
      discount: '0.00',
      total: '1.60',
      pickup: STORE,
      dropoff: HOME,
      dispatchFailure: null,
      createdAt: '2026-12-26T17:30:00Z',
      acceptedAt: '2026-12-26T17:32:00Z',
      ...changes,
    },
    saved: [],
    tickets: [],
    sockets: [],
    sent: [],
    position: (second) => last().send(JSON.stringify({ type: 'position', orderId: ID, tripId: 't', ...at(second) })),
    ends: () => last().send(JSON.stringify({ type: 'ended', orderId: ID, tripId: 't' })),
  };
  await page.route(`**/api/v1/orders/${ID}`, (route) => route.fulfill({ json: delivery.order }));
  await page.route(`**/api/v1/tracking/orders/${ID}/tickets`, async (route) => {
    delivery.tickets.push(`${'t'.repeat(42)}${delivery.tickets.length}`);
    await route.fulfill({ status: 201, json: { ticket: delivery.tickets.at(-1), expiresAt: '2026-12-26T17:41:00Z' } });
  });
  await page.route(`**/api/v1/tracking/orders/${ID}/track*`, (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get('after') ?? -1);
    return route.fulfill({ json: { orderId: ID, points: delivery.saved.filter(({ ts }) => ts > after), nextAfter: null } });
  });
  await page.routeWebSocket(/\/ws\/v1\/tracking/, (socket) => {
    delivery.sockets.push(socket);
    socket.onMessage((message) => delivery.sent.push(message));
  });
  return delivery;
}

const openOrder = async (page: Page) => {
  await openStore(page);
  await page.goto(`/cliente/pedido?id=${ID}`);
};
const distance = (page: Page) => page.getByText(/en línea recta$/);
const updating = (page: Page) => page.getByText('Actualizando…');
const connected = (delivery: Delivery, count: number) => expect.poll(() => delivery.sockets.length, NEXT_READ).toBe(count);
const placeOf = async (page: Page) => (await courierMarker(page).boundingBox())?.x ?? 0;

test('the courier moves by itself until the order is delivered', async ({ page, tiles }) => {
  const delivery = await deliver(page);
  await openOrder(page);
  await connected(delivery, 1);
  await expect(page.getByText('Esperando la ubicación del repartidor')).toBeVisible();
  expect(delivery.sockets[0]?.protocols()).toEqual(['bm.tracking.v1', delivery.tickets[0]]);
  expect(delivery.sockets[0]?.url()).toMatch(/^ws:\/\/[^?]+\/ws\/v1\/tracking$/);

  delivery.position(0);
  await expect(distance(page)).toHaveText('A 530 m en línea recta');
  await expect(page.getByText('Última posición: 12:40:00')).toBeVisible();
  for (const place of ['store', 'destination', 'courier']) await expect(page.locator(`[data-map=${place}]`)).toBeInViewport({ ratio: 1 });
  const before = await placeOf(page);
  delivery.position(30);
  await expect(distance(page)).toHaveText('A 260 m en línea recta');
  await expect.poll(() => placeOf(page)).toBeGreaterThan(before + 20);
  await expect(page.locator('[data-map=route]')).toBeVisible();
  await expect(cancelButton(page)).toHaveCount(0);

  // OpenStreetMap asks for the attribution in sight and for the origin of the page, and gets nothing else
  await expect(page.getByRole('link', { name: '© OpenStreetMap contributors' })).toBeInViewport({ ratio: 1 });
  expect(tiles.length).toBeGreaterThan(0);
  for (const tile of tiles) expect(await tile.headerValue('referer')).toBe(`${new URL(page.url()).origin}/`);

  delivery.order = { ...delivery.order, status: 'DELIVERED', orderVersion: 6, deliveredAt: '2026-12-26T17:41:00Z' };
  delivery.saved = [at(0), at(30), at(60)];
  delivery.ends();
  await expect(page.getByRole('heading', { name: 'Qué pasó' })).toBeVisible();
  await expect(page.locator('[aria-live=polite]').getByText('Tu pedido cambió: Entregado')).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Mapa con el recorrido de la entrega' })).toBeVisible();
  await expect(page.getByRole('link', { name: '© OpenStreetMap contributors' })).toBeVisible();
  expect(delivery.sent).toEqual([]);
  expect(delivery.tickets).toHaveLength(1);
});

test('a cut keeps the last position until a new one arrives, each time with another ticket', async ({ page }) => {
  const delivery = await deliver(page);
  await openOrder(page);
  await connected(delivery, 1);
  delivery.position(10);
  await expect(distance(page)).toBeVisible();
  await expect(updating(page)).toHaveCount(0);

  await delivery.sockets[0]?.close({ code: 1001 });
  await expect(updating(page)).toBeVisible();
  await expect(page.getByText('Última posición: 12:40:10')).toBeVisible();
  await expect(courierMarker(page)).toBeVisible();

  await connected(delivery, 2);
  // The server repeats the saved one, and that says nothing new
  delivery.position(10);
  await delivery.sockets[1]?.close({ code: 1013 });
  await connected(delivery, 3);
  await expect(updating(page)).toBeVisible();
  delivery.position(20);
  await expect(updating(page)).toHaveCount(0);
  await expect(page.getByText('Última posición: 12:40:20')).toBeVisible();
  expect(new Set(delivery.tickets).size).toBe(3);
  expect(delivery.sockets.map((socket) => socket.protocols()[1])).toEqual(delivery.tickets);
});

test('without the images of the map, the delivery is followed all the same', async ({ page }) => {
  await page.route(TILES, (route) => route.abort());
  const delivery = await deliver(page);
  await openOrder(page);
  await connected(delivery, 1);
  delivery.position(0);
  delivery.position(5);
  for (const place of ['store', 'destination', 'courier', 'route']) await expect(page.locator(`[data-map=${place}]`)).toBeVisible();
  await expect(distance(page)).toBeVisible();
});

test('before the order is on its way nobody asks for the courier', async ({ page }) => {
  const delivery = await deliver(page, { status: 'READY_FOR_PICKUP', orderVersion: 3 });
  await openOrder(page);
  await expect(page.getByText('Buscando repartidor…')).toBeVisible();
  delivery.order = { ...delivery.order, status: 'ASSIGNED' };
  await expect(page.getByText('Un repartidor va a la tienda')).toBeVisible(NEXT_READ);
  expect(delivery.tickets).toEqual([]);
  await expect(courierMarker(page)).toHaveCount(0);
  delivery.order = { ...delivery.order, status: 'IN_TRANSIT', orderVersion: 5 };
  await connected(delivery, 1);
  expect(delivery.tickets).toHaveLength(1);
});

test('a reload keeps the route, and the detail keeps its view and goes back to the map', async ({ page }) => {
  const delivery = await deliver(page);
  delivery.saved = [at(0), at(5), at(10), at(15)];
  await openOrder(page);
  await connected(delivery, 1);
  delivery.position(20);
  await expect(page.getByText('Última posición: 12:40:20')).toBeVisible();
  await page.reload();
  // Before the first live position
  await expect(page.getByText('Última posición: 12:40:15')).toBeVisible();
  await expect(updating(page)).toHaveCount(0);
  await expect(page.locator('[data-map=route]')).toHaveAttribute('d', /L/);

  await connected(delivery, 2);
  await page.getByRole('link', { name: 'Ver detalle del pedido' }).click();
  await expect(page).toHaveURL(`/cliente/pedido?id=${ID}&vista=detalle`);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Qué pasó' })).toBeVisible();
  // 2 × $0,35
  await expect(page.getByText('$0,70')).toBeVisible();
  await expect(cancelButton(page)).toHaveCount(0);
  expect(delivery.sockets).toHaveLength(2);
  await page.getByRole('link', { name: 'Volver' }).click();
  await expect(courierMarker(page)).toBeVisible();
});

test('the map follows until the user moves it, and "Centrar" follows again', async ({ page }) => {
  const delivery = await deliver(page);
  await openOrder(page);
  await connected(delivery, 1);
  delivery.position(0);
  await expect(courierMarker(page)).toBeVisible();
  const center = page.getByRole('button', { name: 'Centrar' });
  await expect(center).toHaveCount(0);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.mouse.move(width * 0.5, height * 0.4);
  await page.mouse.down();
  await page.mouse.move(width * 0.5, height * 0.9, { steps: 5 });
  await page.mouse.up();
  await expect(center).toBeVisible();
  delivery.position(3);
  await expect(center).toBeVisible();
  await center.click();
  await expect(center).toHaveCount(0);
  for (const place of ['store', 'destination', 'courier']) await expect(page.locator(`[data-map=${place}]`)).toBeInViewport({ ratio: 1 });
});

test('the store does not download the map', async ({ page, tiles }) => {
  const scripts: Promise<string>[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('.js')) scripts.push(response.text().catch(() => ''));
  });
  await openStore(page);
  await page.waitForLoadState('networkidle');
  expect((await Promise.all(scripts)).filter((text) => text.includes('leaflet-container'))).toEqual([]);
  expect(scripts.length).toBeGreaterThan(0);
  expect(tiles).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test('the map and the delivered order are accessible', async ({ page }) => {
      const problems = async () => {
        const { violations } = await new AxeBuilder({ page }).analyze();
        return violations.filter(({ impact }) => impact === 'serious' || impact === 'critical').map(({ id, nodes }) => ({ id, nodes: nodes.map(({ html }) => html) }));
      };
      const delivery = await deliver(page);
      await openOrder(page);
      await connected(delivery, 1);
      delivery.position(0);
      delivery.position(10);
      await expect(distance(page)).toBeVisible();
      expect(await problems()).toEqual([]);
      await delivery.sockets[0]?.close({ code: 1001 });
      await expect(updating(page)).toBeVisible();
      if (!isPhone(page)) await expect(page.getByRole('button', { name: 'Acercar' })).toBeVisible();
      expect(await problems()).toEqual([]);
      delivery.saved = [at(0), at(30), at(60)];
      delivery.order = { ...delivery.order, status: 'DELIVERED', orderVersion: 6, deliveredAt: '2026-12-26T17:41:00Z' };
      await expect(page.getByRole('img', { name: 'Mapa con el recorrido de la entrega' })).toBeVisible(NEXT_READ);
      expect(await problems()).toEqual([]);
    });
  });
}
