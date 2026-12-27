import { type APIRequestContext, type Page, type Request, test as base } from '@playwright/test';

/** Password of the development issuer (deploy/compose/docker-compose.yml). */
const PASSWORD = process.env.DEMO_PASSWORD ?? 'barrio-local-1';

export async function fillSignIn(page: Page, username: string, password = PASSWORD): Promise<void> {
  await page.getByLabel('Usuario o correo').fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
}

export async function signIn(page: Page, username: string, path = '/login'): Promise<void> {
  await page.goto(path);
  await fillSignIn(page, username);
}

/** An access token, asked for as the page does it. */
export async function accessToken(request: APIRequestContext): Promise<string> {
  const { cognito } = await (await request.get('/api/v1/config')).json();
  const response = await request.post(cognito.endpoint, {
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    data: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: cognito.clientId,
      AuthParameters: { USERNAME: 'demo-customer', PASSWORD: PASSWORD },
    }),
  });
  return (await response.json()).AuthenticationResult.AccessToken;
}

/** One pixel, that Leaflet stretches: enough for the page to have its map */
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
export const TILES = 'https://tile.openstreetmap.org/**';

/** Answers the images of the map, and gives the ones that the page asked for. */
async function answerTiles(page: Page): Promise<Request[]> {
  const requests: Request[] = [];
  await page.route(TILES, async (route) => {
    requests.push(route.request());
    await route.fulfill({ contentType: 'image/png', body: TILE });
  });
  return requests;
}

/** What the browser blocks because of the CSP, and what the page throws. */
function problemsOf(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) problems.push(message.text());
  });
  return problems;
}

/**
 * Every test fails when the browser blocks something because of the CSP, or when the page throws. The images of
 * the map are always answered here: the tests never ask OpenStreetMap for them.
 */
export const test = base.extend<{ cleanPage: void; tiles: Request[]; otherPage: Page }>({
  /** The images that the page asked for */
  tiles: [async ({ page }, use) => use(await answerTiles(page)), { auto: true }],
  cleanPage: [
    async ({ page }, use) => {
      const problems = problemsOf(page);
      await use();
      base.expect(problems).toEqual([]);
    },
    { auto: true },
  ],
  /** The browser of another person: the same size and the same checks, with its own session */
  otherPage: async ({ browser, viewport, hasTouch, locale, baseURL }, provide) => {
    const context = await browser.newContext({ viewport, hasTouch, locale, baseURL });
    const page = await context.newPage();
    await answerTiles(page);
    const problems = problemsOf(page);
    await provide(page);
    base.expect(problems).toEqual([]);
    await context.close();
  },
});

export { expect } from '@playwright/test';
