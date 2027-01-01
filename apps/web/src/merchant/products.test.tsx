import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ForbiddenError, HttpError, NetworkError } from '../api/errors';
import { levelJson } from '../inventory/testing';
import type { Role } from '../session/access';
import { COFFEE, menuJson, MILK, storeJson, YUCA } from '../shop/testing';
import { TENANT_ID } from '../orders/testing';
import { MerchantProvider } from './merchant';
import { ProductsScreen } from './products-screen';
import { MerchantShell } from './shell';

vi.mock('next/navigation', () => ({ usePathname: () => '/comercio/productos', useSearchParams: () => new URLSearchParams() }));

const request = vi.fn<(path: string, init?: { method?: string; body?: string }) => Promise<Response>>();
const api = { request };
let roles: Role[];
vi.mock('../session/app-session', () => ({
  useApi: () => api,
  useSession: () => ({ session: { signOut: vi.fn() }, state: { status: 'signed-in', user: { username: 'rosa', roles, tenantId: TENANT_ID } } }),
}));

type Json = Record<string, unknown>;
/** What the server has, by SKU */
let levels: Map<string, Json>;
let menu: () => unknown;
let stock: () => unknown;
/** Answers a change instead of the server */
let put: ((sku: string, body: Json) => unknown) | undefined;
let clock = 0;

const save = (sku: string, changes: Json) => {
  const level = { ...levelJson({ sku, reserved: 0, soldOut: false }), ...levels.get(sku), ...changes, updatedAt: `2027-01-01T13:00:00.${String(++clock).padStart(6, '0')}Z` };
  levels.set(sku, level);
  return level;
};
const down = () => {
  throw new HttpError(503, 2_000, undefined, { code: 'INVENTORY_UNAVAILABLE' });
};
const changes = () => request.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([path, init]) => [path, JSON.parse(String(init?.body))]);

beforeEach(() => {
  vi.useFakeTimers();
  roles = ['TENANT_OWNER'];
  levels = new Map([
    ['SKU-PAN-YUCA', levelJson()],
    ['SKU-CAFE', levelJson({ sku: 'SKU-CAFE', available: 0, reserved: 0 })],
  ]);
  menu = () => menuJson(storeJson(), [YUCA, COFFEE, MILK]);
  stock = () => ({ items: [...levels.values()] });
  put = undefined;
  request.mockReset().mockImplementation(async (path, init) => {
    if (init?.method === 'PUT') {
      const [, , , , sku = '', isMark] = path.split('/');
      const body = JSON.parse(String(init.body)) as Json;
      if (put) return Response.json(put(sku, body));
      return Response.json(save(sku, isMark ? { soldOut: body['soldOut'] } : { available: body['available'] }));
    }
    if (path === '/api/v1/inventory') return Response.json(stock());
    if (path === '/api/v1/stores') return Response.json({ items: [storeJson()] });
    if (path.endsWith('/menu')) return Response.json(menu());
    return Response.json({ items: [], nextCursor: null });
  });
});

afterEach(() => vi.useRealTimers());

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
async function open() {
  render(
    <MerchantProvider>
      <MerchantShell>
        <ProductsScreen />
      </MerchantShell>
    </MerchantProvider>,
  );
  await pass();
}
const row = (name: string) => within(screen.getByText(name, { selector: 'li *' }).closest('li') as HTMLElement);
const toggle = (name: string) => screen.queryByRole('switch', { name: `Disponible: ${name}` });
const click = async (element: HTMLElement) => {
  fireEvent.click(element);
  await pass();
};
const dialog = () => within(screen.getByRole('dialog'));
const field = () => dialog().getByRole('textbox', { name: 'Unidades disponibles para vender' });
const openDialog = (name = 'Ajustar Pan de yuca') => click(screen.getByRole('button', { name }));
const write = (units: string) => fireEvent.change(field(), { target: { value: units } });
const submit = () => click(dialog().getByRole('button', { name: 'Guardar' }));

describe('each product says what it has', () => {
  test('units, the ones in orders, none, and without stock registered', async () => {
    await open();
    expect(row('Pan de yuca').getByText('12 disponibles')).toBeVisible();
    expect(row('Pan de yuca').getByText('2 apartadas en pedidos sin pagar')).toBeVisible();
    expect(row('Pan de yuca').getByText('$0,35')).toBeVisible();
    expect(row('Café pasado').getByText('Sin unidades')).toBeVisible();
    expect(row('Leche entera').getByText('Sin stock registrado: no se puede vender')).toBeVisible();
    expect(toggle('Leche entera')).toBeNull();
    expect(screen.getByRole('link', { name: 'Productos' })).toHaveAttribute('aria-current', 'page');
  });

  test('marked by the store, and sold out in Strapi', async () => {
    save('SKU-PAN-YUCA', { soldOut: true });
    menu = () => menuJson(storeJson(), [YUCA, { ...COFFEE, available: false }]);
    await open();
    expect(row('Pan de yuca').getByText('Agotado · lo marcó la tienda. Conserva 12 unidades')).toBeVisible();
    expect(toggle('Pan de yuca')).not.toBeChecked();
    expect(row('Café pasado').getByText('Agotado en el catálogo. Se cambia en Strapi, no aquí')).toBeVisible();
    expect(toggle('Café pasado')).toBeNull();
  });

  test('a SKU of the stock that is not in the menu is not shown', async () => {
    save('SKU-WRONG', { available: 5 });
    await open();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  test('the search does not need the accents', async () => {
    await open();
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar por nombre' }), { target: { value: 'cafe' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar por nombre' }), { target: { value: 'sushi' } });
    expect(screen.getByRole('heading', { name: 'Ningún producto tiene ese nombre' })).toBeVisible();
  });
});

test('the staff marks, and sees no control of the units', async () => {
  roles = ['TENANT_STAFF'];
  await open();
  expect(row('Pan de yuca').getByText('12 disponibles')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Ajustar|Registrar/ })).not.toBeInTheDocument();
  await click(toggle('Pan de yuca') as HTMLElement);
  expect(row('Pan de yuca').getByText(/^Agotado · lo marcó la tienda/)).toBeVisible();
  expect(screen.getByText('Pan de yuca quedó agotado')).toBeVisible();
  await click(toggle('Pan de yuca') as HTMLElement);
  expect(row('Pan de yuca').getByText('12 disponibles')).toBeVisible();
  expect(changes()).toEqual([
    ['/api/v1/inventory/SKU-PAN-YUCA/sold-out', { soldOut: true }],
    ['/api/v1/inventory/SKU-PAN-YUCA/sold-out', { soldOut: false }],
  ]);
});

describe('when something cannot be read', () => {
  test('without the stock, the products stay, without controls', async () => {
    stock = down;
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos cargar el stock.');
    expect(row('Pan de yuca').getByText('$0,35')).toBeVisible();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ajustar|Registrar/ })).not.toBeInTheDocument();
    stock = () => ({ items: [...levels.values()] });
    await click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(row('Pan de yuca').getByText('12 disponibles')).toBeVisible();
  });

  test('without the catalog there are no products', async () => {
    menu = down;
    await open();
    expect(screen.getByRole('heading', { name: 'No pudimos cargar tus productos' })).toBeVisible();
    menu = () => menuJson(storeJson(), []);
    await click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(screen.getByRole('heading', { name: 'Tu tienda aún no tiene productos' })).toBeVisible();
  });
});

describe('the owner adjusts the units', () => {
  test('with what it does to the ones in orders, and what the owner saw', async () => {
    await open();
    await openDialog();
    expect(field()).toHaveValue('12');
    expect(field()).toHaveAccessibleDescription(
      'Quedarán exactamente estas unidades a la venta, de 0 a 9999. Las 2 apartadas en pedidos no se tocan.',
    );
    write('20');
    await submit();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Pan de yuca: 20 disponibles.')).toBeVisible();
    expect(row('Pan de yuca').getByText('20 disponibles')).toBeVisible();
    expect(changes()).toEqual([['/api/v1/inventory/SKU-PAN-YUCA', { available: 20, expectedAvailable: 12 }]]);
  });

  test.each(['', '-1', '1.5', '10000', 'many'])('"%s" is not a number of units', async (units) => {
    await open();
    await openDialog();
    write(units);
    expect(dialog().getByRole('button', { name: 'Guardar' })).toBeDisabled();
  });

  test('a product without stock is registered from 0', async () => {
    await open();
    await openDialog('Registrar stock de Leche entera');
    expect(field()).toHaveValue('');
    write('6');
    await submit();
    expect(changes()).toEqual([['/api/v1/inventory/SKU-LECHE-ENTERA', { available: 6, expectedAvailable: 0 }]]);
    expect(toggle('Leche entera')).toBeChecked();
  });

  test('new units do not sell a product that is marked: it says so before and after', async () => {
    save('SKU-PAN-YUCA', { soldOut: true });
    await open();
    await openDialog();
    const warning = 'Sigue marcado como agotado. Para venderlo, márcalo como disponible.';
    expect(dialog().getByText(warning)).toBeVisible();
    write('20');
    await submit();
    expect(screen.getByText(`Pan de yuca: 20 disponibles. ${warning}`)).toBeVisible();
    await click(screen.getByRole('button', { name: 'Marcar disponible' }));
    expect(row('Pan de yuca').getByText('20 disponibles')).toBeVisible();
  });

  test('somebody changed it meanwhile: what was written stays, and it is sent over the units of now', async () => {
    await open();
    await openDialog();
    write('20');
    save('SKU-PAN-YUCA', { available: 8 });
    put = () => {
      throw new HttpError(409, undefined, undefined, { code: 'STOCK_CHANGED', available: 8 });
    };
    await submit();
    expect(dialog().getByRole('alert')).toHaveTextContent('El stock cambió mientras escribías: ahora hay 8 (antes 12). Revisa y guarda de nuevo.');
    expect(field()).toHaveValue('20');
    put = undefined;
    await submit();
    expect(changes()[1]).toEqual(['/api/v1/inventory/SKU-PAN-YUCA', { available: 20, expectedAvailable: 8 }]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a 503: blocked until the stock is read, and then it says what there is', async () => {
    await open();
    await openDialog();
    write('20');
    put = down;
    await submit();
    expect(dialog().getByRole('status')).toHaveTextContent('No sabemos si el cambio se guardó. Estamos revisando el stock.');
    expect(field()).toBeDisabled();
    expect(dialog().getByRole('button', { name: 'Guardar' })).toBeDisabled();
    await pass(2_100);
    expect(dialog().getByRole('alert')).toHaveTextContent('Revisamos el stock: sigue en 12. Revisa y guarda de nuevo.');
    expect(field()).toHaveValue('20');
    expect(changes()).toHaveLength(1);
  });

  test('a 503 to a change that was saved ends as saved', async () => {
    await open();
    await openDialog();
    write('20');
    put = (sku, { available }) => {
      save(sku, { available });
      return down();
    };
    await submit();
    await pass(2_100);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Pan de yuca: 20 disponibles.')).toBeVisible();
    expect(changes()).toHaveLength(1);
  });

  test('without any answer, "Revisar" is the only way on', async () => {
    await open();
    await openDialog();
    write('20');
    put = () => {
      throw new NetworkError();
    };
    stock = () => {
      throw new NetworkError();
    };
    await submit();
    await pass(2_100);
    expect(dialog().getByRole('alert')).toHaveTextContent(/no pudimos leer el stock/);
    expect(dialog().queryByRole('button', { name: 'Guardar' })).not.toBeInTheDocument();
    // Closing the dialog does not forget it
    await click(dialog().getByRole('button', { name: 'Volver' }));
    expect(screen.getByRole('button', { name: 'Ajustar Pan de yuca' })).toBeDisabled();
    stock = () => ({ items: [...levels.values()] });
    await click(row('Pan de yuca').getByRole('button', { name: 'Revisar' }));
    expect(row('Pan de yuca').getByRole('alert')).toHaveTextContent('Revisamos el stock: sigue en 12.');
    expect(screen.getByRole('button', { name: 'Ajustar Pan de yuca' })).toBeEnabled();
    expect(changes()).toHaveLength(1);
  });
});

test('the switch follows the same rule after a 503, and says when the account may not', async () => {
  await open();
  put = down;
  await click(toggle('Pan de yuca') as HTMLElement);
  expect(row('Pan de yuca').getByRole('status')).toHaveTextContent('Estamos revisando el stock.');
  expect(toggle('Pan de yuca')).toBeDisabled();
  await pass(2_100);
  expect(row('Pan de yuca').getByRole('alert')).toHaveTextContent('Revisamos el stock: el producto sigue disponible. Vuelve a intentar.');
  put = () => {
    throw new ForbiddenError();
  };
  await click(toggle('Pan de yuca') as HTMLElement);
  expect(row('Pan de yuca').getByRole('alert')).toHaveTextContent('Tu cuenta no puede hacer esto.');
  await click(row('Pan de yuca').getByRole('button', { name: 'Entendido' }));
  expect(row('Pan de yuca').queryByRole('alert')).not.toBeInTheDocument();
});
