import { expect, fillSignIn, signIn, test } from './fixtures';

test('a customer signs in and sees the customer zone', async ({ page }) => {
  await signIn(page, 'demo-customer', '/');
  await expect(page).toHaveURL('/cliente');
  await expect(page.getByRole('main')).toContainText('demo-customer');
  await expect(page.getByRole('main')).toContainText('cliente');
});

test('a customer who opens the merchant zone sees "Acceso denegado"', async ({ page }) => {
  await signIn(page, 'demo-customer');
  await expect(page).toHaveURL('/cliente');
  await page.goto('/comercio');
  await expect(page).toHaveURL('/acceso-denegado');
  await expect(page).toHaveTitle('Acceso denegado · BarrioMarket');
  await expect(page.getByText('Acceso denegado', { exact: true })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Tu cuenta de cliente no puede ver esta página.');
  await page.getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL('/cliente');
});

for (const username of ['demo-staff', 'demo-owner']) {
  test(`${username} enters the merchant zone, and not the customer one`, async ({ page }) => {
    await signIn(page, username);
    await expect(page).toHaveURL('/comercio');
    await page.goto('/cliente');
    await expect(page).toHaveURL('/acceso-denegado');
  });
}

test('a courier gets the explanation and can only sign out', async ({ page }) => {
  await signIn(page, 'demo-courier');
  await expect(page).toHaveURL('/acceso-denegado');
  await expect(page.getByRole('main')).toContainText('Esta web es para clientes y comercios.');
  await expect(page.getByRole('link')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page).toHaveURL('/login');
});

test('a reload keeps the session, and signing out ends it', async ({ page }) => {
  await signIn(page, 'demo-customer');
  await expect(page.getByRole('heading', { name: 'Tu sesión' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Tu sesión' })).toBeVisible();

  const storage = () => page.evaluate(() => [Object.keys(sessionStorage), Object.keys(localStorage), document.cookie]);
  expect(await storage()).toEqual([['bm.refresh-token'], [], '']);
  const revoked = page.waitForRequest((request) => request.headers()['x-amz-target']?.endsWith('.RevokeToken') ?? false);
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await revoked;
  await expect(page).toHaveURL('/login');
  expect(await storage()).toEqual([[], [], '']);
  await page.goto('/cliente');
  await expect(page).toHaveURL('/login?volver=%2Fcliente');
});

test('after signing in, the user returns to the route that asked for the session', async ({ page }) => {
  await page.goto('/comercio?vista=1');
  await expect(page).toHaveURL('/login?volver=%2Fcomercio%3Fvista%3D1');
  await fillSignIn(page, 'demo-owner');
  await expect(page).toHaveURL('/comercio?vista=1');
});

for (const target of ['//example.com', 'https://example.com/cliente', '/comercio', '/cliente/..//example.com']) {
  test(`the return route ${target} is ignored`, async ({ page }) => {
    await signIn(page, 'demo-customer', `/login?volver=${encodeURIComponent(target)}`);
    await expect(page).toHaveURL('/cliente');
  });
}

test('wrong password, unknown user and administrator', async ({ page }) => {
  await page.goto('/login');
  await fillSignIn(page, 'demo-customer', 'wrong');
  await expect(page.getByText('Usuario o contraseña incorrectos.')).toBeVisible();
  await fillSignIn(page, 'nobody');
  await expect(page.getByText('Usuario o contraseña incorrectos.')).toBeVisible();
  await fillSignIn(page, 'bm-global-admin');
  await expect(page.getByText('Las cuentas de administración no ingresan por esta página.')).toBeVisible();
});

test('without network, SHR-07 appears and "Reintentar" opens the app', async ({ page }) => {
  await page.route('**/api/v1/config', (route) => route.abort('internetdisconnected'));
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sin conexión' })).toBeVisible();
  await page.unroute('**/api/v1/config');
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByRole('heading', { name: 'Hola de nuevo' })).toBeVisible();
});
