import { readFile } from 'node:fs/promises';
import { asStore, courierMarker, NEXT_READ, openStore, placeIn, SERVER } from './customer';
import { expect, test } from './fixtures';
import { signIn as tokenOf } from '../scripts/order.mjs';

/*
 * The whole system: the order, the dispatch, the positions of courier-sim over MQTT and the WebSocket, all behind
 * Kong. Only the images of the map are not real. The courier (tracking-courier-001, alone in its area) is also the
 * one of apps/e2e-tests, so the two suites never run at the same time, and here only this test asks for it.
 */
test('a real courier brings the order, and its route is kept', async ({ page }) => {
  test.setTimeout(120_000);
  const area = JSON.parse(await readFile(new URL('../../e2e-tests/tracking-area.json', import.meta.url), 'utf8')) as {
    centerLat: number;
    centerLon: number;
  };
  const store = { lat: area.centerLat, lon: area.centerLon };
  // About 420 m away, inside the area
  const id = await placeIn(await tokenOf(SERVER, 'demo-customer'), store, { lat: store.lat + 0.003, lon: store.lon + 0.0025 });
  const sockets: { url: string; closed: Promise<unknown> }[] = [];
  page.on('websocket', (socket) => sockets.push({ url: socket.url(), closed: socket.waitForEvent('close', { timeout: 0 }) }));

  await openStore(page);
  await page.goto(`/cliente/pedido?id=${id}`);
  await asStore(id, 'pay', 'accept', 'ready');
  await expect(page.getByText(/^(Buscando repartidor…|Un repartidor va a la tienda)$/)).toBeVisible(NEXT_READ);
  await expect(page.getByText('Un repartidor va a la tienda')).toBeVisible({ timeout: 40_000 });
  expect(sockets).toEqual([]);

  await expect(page.getByText(/en línea recta$/)).toBeVisible({ timeout: 40_000 });
  expect(sockets[0]?.url).toBe(`${SERVER.replace(/^http/, 'ws')}/ws/v1/tracking`);
  // Several different places, without a reload
  const seen = new Set<string>();
  await expect
    .poll(async () => seen.add((await courierMarker(page).getAttribute('style', { timeout: 1_000 })) ?? '').size, { timeout: 15_000, intervals: [300] })
    .toBeGreaterThanOrEqual(5);
  await expect(page.locator('[data-map=route]')).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Qué pasó' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[aria-live=polite]').getByText('Tu pedido cambió: Entregado')).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Mapa con el recorrido de la entrega' })).toBeVisible(NEXT_READ);
  await sockets[0]?.closed;
  expect(sockets).toHaveLength(1);
});
