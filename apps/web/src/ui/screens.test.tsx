import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { NetworkError } from '../api/errors';
import { CognitoError } from '../session/cognito';
import { DeniedScreen } from './denied-screen';
import { SessionScreen } from './session-screen';
import { SignInScreen } from './sign-in-screen';
import { SplashScreen } from './splash-screen';
import { UnavailableScreen } from './unavailable-screen';

describe('SHR-01', () => {
  test('explains the wait after 4 seconds', () => {
    vi.useFakeTimers();
    render(<SplashScreen />);
    expect(screen.getByRole('heading', { name: 'BarrioMarket' })).toBeVisible();
    act(() => vi.advanceTimersByTime(3_999));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('status')).toHaveTextContent('Conectando con tu barrio…');
    vi.useRealTimers();
  });
});

describe('SHR-02', () => {
  const submit = () => screen.getByRole('button', { name: 'Iniciar sesión' });

  test('needs both fields, and Enter sends the form', async () => {
    const onSignIn = vi.fn(async () => undefined);
    render(<SignInScreen expired={false} onSignIn={onSignIn} />);
    expect(submit()).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Usuario o correo'), ' demo-customer ');
    expect(submit()).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Contraseña'), 'a b{Enter}');
    expect(onSignIn).toHaveBeenCalledExactlyOnceWith('demo-customer', 'a b');
    // The fields stay blocked until the app changes the screen
    expect(submit()).toBeDisabled();
    expect(screen.getByLabelText('Contraseña')).toBeDisabled();
  });

  test('shows the reason of a failure and lets the user try again', async () => {
    const onSignIn = vi.fn().mockRejectedValueOnce(new CognitoError('NotAuthorizedException', '', 400));
    onSignIn.mockRejectedValueOnce(new NetworkError('x'));
    render(<SignInScreen expired onSignIn={onSignIn} />);
    expect(screen.getByRole('status')).toHaveTextContent('Tu sesión terminó. Vuelve a ingresar.');
    await userEvent.type(screen.getByLabelText('Usuario o correo'), 'ana');
    await userEvent.type(screen.getByLabelText('Contraseña'), 'x{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Usuario o contraseña incorrectos.');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await userEvent.click(submit());
    expect(screen.getByRole('alert')).toHaveTextContent('No hay conexión.');
  });

  test('the password can be shown and hidden', async () => {
    render(<SignInScreen expired={false} onSignIn={vi.fn()} />);
    const toggle = screen.getByRole('button', { name: 'Mostrar contraseña' });
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'password');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('type', 'text');
  });

  test('offers nothing that does not exist yet', () => {
    render(<SignInScreen expired={false} onSignIn={vi.fn()} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText(/olvidaste|crear cuenta/i)).not.toBeInTheDocument();
  });
});

describe('SHR-07', () => {
  test('retries when asked and every 10 seconds, but not while it is retrying', () => {
    vi.useFakeTimers();
    const onRetry = vi.fn();
    const { rerender } = render(<UnavailableScreen reason="offline" retrying={false} onRetry={onRetry} />);
    expect(screen.getByRole('heading', { name: 'Sin conexión' })).toBeVisible();
    act(() => vi.advanceTimersByTime(10_000));
    expect(onRetry).toHaveBeenCalledTimes(1);
    rerender(<UnavailableScreen reason="server" retrying onRetry={onRetry} />);
    expect(screen.getByRole('heading', { name: 'Algo no salió bien' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeDisabled();
    act(() => vi.advanceTimersByTime(30_000));
    expect(onRetry).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('SHR-08', () => {
  test('a role with a zone can go back to it', () => {
    render(<DeniedScreen roles={['CUSTOMER']} onSignOut={vi.fn()} />);
    expect(screen.getByText('Acceso denegado')).toBeVisible();
    expect(screen.getByRole('main')).toHaveTextContent('Tu cuenta de cliente no puede ver esta página.');
    expect(screen.getByRole('link', { name: 'Ir al inicio' })).toHaveAttribute('href', '/cliente');
  });

  test.each([
    ['COURIER', 'repartidor'],
    ['GLOBAL_ADMIN', 'administración'],
  ] as const)('%s gets the explanation and can only sign out', async (role, name) => {
    const onSignOut = vi.fn();
    render(<DeniedScreen roles={[role]} onSignOut={onSignOut} />);
    expect(screen.getByRole('main')).toHaveTextContent(`Tu cuenta de ${name} no puede ver esta página.`);
    expect(screen.getByRole('main')).toHaveTextContent('Esta web es para clientes y comercios.');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});

test('the first screen of a zone has only the session and the way out', () => {
  render(<SessionScreen user={{ username: 'demo-staff', roles: ['TENANT_STAFF'] }} onSignOut={vi.fn()} />);
  expect(screen.getByRole('main')).toHaveTextContent('demo-staff');
  expect(screen.getByRole('main')).toHaveTextContent('personal de comercio');
  expect(screen.getAllByRole('button')).toHaveLength(1);
});
