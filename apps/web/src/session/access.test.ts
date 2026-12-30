import { describe, expect, test } from 'vitest';
import { canEnter, destinationAfterSignIn, homeOf, loginReturningTo, type Role, ROLES } from './access';
import { userOf } from './claims';
import { fakeToken } from './testing';

describe('who enters each zone', () => {
  test.each<[Role, boolean, boolean, string]>([
    ['CUSTOMER', true, false, '/cliente'],
    ['TENANT_OWNER', false, true, '/comercio'],
    ['TENANT_STAFF', false, true, '/comercio'],
    ['COURIER', false, false, '/acceso-denegado'],
    ['GLOBAL_ADMIN', false, false, '/acceso-denegado'],
  ])('%s', (role, customerZone, merchantZone, home) => {
    expect(canEnter([role], '/cliente')).toBe(customerZone);
    expect(canEnter([role], '/comercio/pedidos')).toBe(merchantZone);
    expect(homeOf([role])).toBe(home);
  });

  test('a user without groups enters nowhere', () => {
    expect(homeOf([])).toBe('/acceso-denegado');
  });

  test('a longer name is another route', () => {
    expect(canEnter(['CUSTOMER'], '/clientes')).toBe(false);
  });
});

describe('route after signing in', () => {
  test.each([
    ['/cliente', '/cliente'],
    ['/cliente/pedidos', '/cliente/pedidos'],
    ['/cliente/pedidos?id=7#mapa', '/cliente/pedidos?id=7#mapa'],
    ['/cliente?x=//otro-sitio', '/cliente?x=//otro-sitio'],
  ])('%s is kept', (requested, expected) => {
    expect(destinationAfterSignIn(['CUSTOMER'], requested)).toBe(expected);
  });

  test.each([
    null,
    '',
    '/',
    '/login',
    '/acceso-denegado',
    '/clientes',
    'cliente',
    '//otro-sitio',
    '//otro-sitio/cliente',
    '/\\otro-sitio',
    '\\\\otro-sitio',
    'https://otro-sitio.example/cliente',
    'http:/cliente',
    'javascript:alert(1)',
    ' /cliente',
    '/\t/otro-sitio',
    // Resolved by the browser to something outside the zone
    '/cliente/..//otro-sitio',
    '/cliente/%2e%2e//otro-sitio',
    '/cliente/../login',
    // A zone of another role, directly or through dots
    '/comercio',
    '/cliente/../comercio',
  ])('%j goes to the home of the role', (requested) => {
    expect(destinationAfterSignIn(['CUSTOMER'], requested)).toBe('/cliente');
  });

  test('a role without a zone never gets the requested route', () => {
    expect(destinationAfterSignIn(['COURIER'], '/cliente')).toBe('/acceso-denegado');
  });

  test('the address of the sign-in screen carries the whole route', () => {
    const route = '/comercio/pedidos?estado=listo&hora=1';
    const params = new URL(loginReturningTo(route), 'http://x').searchParams;
    expect(params.get('volver')).toBe(route);
  });
});

describe('claims', () => {
  test('the role comes from cognito:groups, and other groups are ignored', () => {
    expect(userOf(fakeToken(['us-east-1_Google', 'TENANT_STAFF'], 'x', 'José'))).toEqual({
      username: 'José',
      roles: ['TENANT_STAFF'],
    });
    expect(ROLES).toHaveLength(5);
  });

  test('the store is the one of tenant_id, if it is a tenant', () => {
    const tenant = '15af634e-0c92-4945-ae39-30f197739a34';
    const user = (claim: unknown) => userOf(fakeToken(['TENANT_OWNER'], 'x', 'rosa', { tenant_id: claim }));
    expect(user(tenant)?.tenantId).toBe(tenant);
    expect(user('la-espiga')?.tenantId).toBeUndefined();
    expect(user(undefined)?.tenantId).toBeUndefined();
  });
});
