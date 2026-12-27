import { once } from 'node:events';
import { createServer } from 'node:http';
import { accessToken, expect, signIn, test } from './fixtures';

test('the token of the session opens the API through Kong, and without it the answer is 401', async ({ request }) => {
  const token = await accessToken(request);
  const orders = await request.get('/api/v1/orders', { headers: { Authorization: `Bearer ${token}` } });
  expect(orders.status()).toBe(200);
  expect((await request.get('/api/v1/orders')).status()).toBe(401);
});

test('unknown API and WebSocket paths never get a page of the app', async ({ request }) => {
  for (const path of ['/api/v9/unknown', '/ws/v1/unknown']) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    expect(response.headers()['content-type']).toContain('application/problem+json');
  }
  expect((await request.get('/no-existe')).status()).toBe(404);
});

test('the policy of the page allows the WebSocket of its own address', async ({ page }) => {
  await page.goto('/login');
  const blocked = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (event) => violations.push(event.blockedURI));
    const open = (url: string) =>
      new Promise((resolve) => {
        try {
          const socket = new WebSocket(url);
          socket.onerror = resolve;
          socket.onopen = resolve;
        } catch (error) {
          resolve(error);
        }
      });
    await open(`ws://${location.host}/ws/v1/tracking?ticket=none`);
    return violations;
  });
  expect(blocked).toEqual([]);
});

/** Same as the NLB of AWS Academy: a name that is not localhost, over plain HTTP. */
test('from an insecure origin, the user signs in and keeps the session', async ({ page, baseURL }) => {
  const origin = `http://barriomarket.test:${new URL(baseURL ?? '').port}`;
  await signIn(page, 'demo-customer', `${origin}/login`);
  await expect(page).toHaveURL(`${origin}/cliente`);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Panadería La Espiga' })).toBeVisible();
});

/**
 * The headers of the API close it to other sites, but not to the origins that CORS allows. The page comes from a
 * real server: Chromium does not let one that the test answers by itself ask localhost.
 */
test('a page of a development server reads the API, and one without CORS gets nothing', async ({ page, request, baseURL }, { project }) => {
  // The two origins of the values of Helm, one in each size, because the sizes run at the same time
  const port = project.name === 'mobile' ? 5173 : 3000;
  const server = createServer((_, response) => response.setHeader('Content-Type', 'text/html').end('<!doctype html><title>dev</title>'));
  await once(server.listen(port), 'listening');
  try {
    const token = await accessToken(request);
    await page.goto(`http://localhost:${port}/`);
    const read = (path: string, init: RequestInit) =>
      page.evaluate(([url, options]) => fetch(url, options).then((r) => r.status, () => 'blocked'), [`${baseURL}${path}`, init] as const);

    expect(await read('/api/v1/config', {})).toBe(200);
    // With Authorization, so the browser asks with a preflight first
    expect(await read('/api/v1/orders', { headers: { Authorization: `Bearer ${token}` } })).toBe(200);
    // As an <img> or a <script> of another site would ask
    expect(await read('/api/v1/config', { mode: 'no-cors' })).toBe('blocked');
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
