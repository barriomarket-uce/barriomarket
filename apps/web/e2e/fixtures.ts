import { type Page, type Request, test as base } from '@playwright/test';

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

/** One pixel, that Leaflet stretches: enough for the page to have its map */
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
export const TILES = 'https://tile.openstreetmap.org/**';

/**
 * Every test fails when the browser blocks something because of the CSP, or when the page throws. The images of
 * the map are always answered here: the tests never ask OpenStreetMap for them.
 */
export const test = base.extend<{ cleanPage: void; tiles: Request[] }>({
  /** The images that the page asked for */
  tiles: [
    async ({ page }, use) => {
      const requests: Request[] = [];
      await page.route(TILES, async (route) => {
        requests.push(route.request());
        await route.fulfill({ contentType: 'image/png', body: TILE });
      });
      await use(requests);
    },
    { auto: true },
  ],
  cleanPage: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (error) => problems.push(error.message));
      page.on('console', (message) => {
        if (/Content Security Policy/i.test(message.text())) problems.push(message.text());
      });
      await use();
      base.expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';
