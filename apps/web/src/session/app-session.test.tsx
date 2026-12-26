import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { usePathname } from 'next/navigation';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Fetch } from '../api/errors';
import { AppSessionProvider, useSession } from './app-session';
import { fakeToken } from './testing';
import { Zone } from './zone';

const router = { replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: vi.fn() }));

const CONFIG = { cognito: { region: 'us-east-1', userPoolId: 'p', clientId: 'c', endpoint: 'https://cognito.example/' } };
let config: () => Promise<Response>;
let groups: string[];

function SignOut() {
  const { session } = useSession();
  return <button onClick={() => void session.signOut()}>Salir</button>;
}

function open(path: string) {
  vi.mocked(usePathname).mockReturnValue(path.split('?')[0] ?? path);
  window.history.replaceState(null, '', path);
  return render(
    <AppSessionProvider>
      <Zone>
        <p>Contenido de la zona</p>
        <SignOut />
      </Zone>
    </AppSessionProvider>,
  );
}

beforeEach(() => {
  router.replace.mockReset();
  groups = ['CUSTOMER'];
  config = async () => Response.json(CONFIG);
  vi.stubGlobal(
    'fetch',
    vi.fn<Fetch>(async (url) =>
      url.endsWith('/api/v1/config')
        ? config()
        : Response.json({ AuthenticationResult: { AccessToken: fakeToken(groups), ExpiresIn: 3600 } }),
    ),
  );
});

test('without a session, the zone goes to the sign-in screen and remembers the route', async () => {
  open('/cliente/pedidos?id=7');
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login?volver=%2Fcliente%2Fpedidos%3Fid%3D7'));
  expect(screen.queryByText('Contenido de la zona')).not.toBeInTheDocument();
});

test('a reload keeps the session, and signing out leaves without a route to come back to', async () => {
  sessionStorage.setItem('bm.refresh-token', 'r');
  open('/cliente');
  await userEvent.click(await screen.findByRole('button', { name: 'Salir' }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/login'));
});

test.each([['COURIER'], ['TENANT_OWNER'], ['GLOBAL_ADMIN']])('%s does not see the customer zone', async (group) => {
  groups = [group];
  sessionStorage.setItem('bm.refresh-token', 'r');
  open('/cliente');
  await waitFor(() => expect(router.replace).toHaveBeenCalledExactlyOnceWith('/acceso-denegado'));
  expect(screen.queryByText('Contenido de la zona')).not.toBeInTheDocument();
});

test('without an answer in time, SHR-07 blames the service and not the network', async () => {
  config = async () => Promise.reject(new DOMException('x', 'TimeoutError'));
  open('/cliente');
  expect(await screen.findByRole('heading', { name: 'Algo no salió bien' })).toBeVisible();
});

test('a configuration that fails shows SHR-07, and retrying opens the app', async () => {
  config = async () => new Response(null, { status: 503 });
  sessionStorage.setItem('bm.refresh-token', 'r');
  open('/cliente');
  expect(await screen.findByRole('heading', { name: 'Algo no salió bien' })).toBeVisible();
  config = async () => Promise.reject(new TypeError('Failed to fetch'));
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
  expect(await screen.findByRole('heading', { name: 'Sin conexión' })).toBeVisible();
  config = async () => Response.json(CONFIG);
  await act(async () => userEvent.click(screen.getByRole('button', { name: 'Reintentar' })));
  expect(await screen.findByText('Contenido de la zona')).toBeVisible();
});
