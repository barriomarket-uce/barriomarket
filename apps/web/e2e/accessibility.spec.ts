import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, signIn, test } from './fixtures';

async function seriousProblems(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .map(({ id, nodes }) => ({ id, nodes: nodes.map(({ html, failureSummary }) => `${html} ${failureSummary}`) }));
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test('/login, also with an error', async ({ page }) => {
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await signIn(page, 'nobody');
      await expect(page.getByText('Usuario o contraseña incorrectos.')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('the zone and /acceso-denegado', async ({ page }) => {
      await signIn(page, 'demo-customer');
      await expect(page.getByRole('heading', { name: 'Tu sesión' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      await page.goto('/comercio');
      await expect(page.getByText('Acceso denegado', { exact: true })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });

    test('SHR-01 and SHR-07', async ({ page }) => {
      let fail: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (fail = resolve));
      await page.route('**/api/v1/config', async (route) => {
        await held;
        await route.abort();
      });
      await page.goto('/');
      await expect(page.getByText('Conectando con tu barrio…')).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
      fail();
      await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible();
      expect(await seriousProblems(page)).toEqual([]);
    });
  });
}

test('the sign-in works with the keyboard alone', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Usuario o correo')).toBeFocused();
  await page.keyboard.type('demo-customer');
  await page.keyboard.press('Tab');
  await page.keyboard.type(process.env.DEMO_PASSWORD ?? 'barrio-local-1');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Mostrar contraseña' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/cliente');
});
