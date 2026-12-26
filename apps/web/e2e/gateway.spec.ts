import type { APIRequestContext } from '@playwright/test';
import { expect, signIn, test } from './fixtures';

/** An access token, asked for as the page does it. */
async function accessToken(request: APIRequestContext): Promise<string> {
  const { cognito } = await (await request.get('/api/v1/config')).json();
  const response = await request.post(cognito.endpoint, {
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    data: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: cognito.clientId,
      AuthParameters: { USERNAME: 'demo-customer', PASSWORD: process.env.DEMO_PASSWORD ?? 'barrio-local-1' },
    }),
  });
  return (await response.json()).AuthenticationResult.AccessToken;
}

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
