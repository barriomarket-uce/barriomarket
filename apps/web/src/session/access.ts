/** Cognito groups (ADR-014). */
export const ROLES = ['CUSTOMER', 'TENANT_OWNER', 'TENANT_STAFF', 'COURIER', 'GLOBAL_ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_NAMES: Record<Role, string> = {
  CUSTOMER: 'cliente',
  TENANT_OWNER: 'dueño de comercio',
  TENANT_STAFF: 'personal de comercio',
  COURIER: 'repartidor',
  GLOBAL_ADMIN: 'administración',
};

export const DENIED_PATH = '/acceso-denegado';
export const LOGIN_PATH = '/login';
export const RETURN_PARAM = 'volver';

/** The zones of this app and who enters each one. Hiding a screen is not security: the services check the role. */
const ZONES: { path: string; roles: readonly Role[] }[] = [
  { path: '/cliente', roles: ['CUSTOMER'] },
  { path: '/comercio', roles: ['TENANT_OWNER', 'TENANT_STAFF'] },
];

const isIn = (path: string, zone: string) => path === zone || path.startsWith(`${zone}/`);

export function canEnter(roles: readonly Role[], path: string): boolean {
  return ZONES.some((zone) => isIn(path, zone.path) && zone.roles.some((role) => roles.includes(role)));
}

/** First screen of a role. The roles without a zone in this app get the explanation. */
export function homeOf(roles: readonly Role[]): string {
  return ZONES.find((zone) => canEnter(roles, zone.path))?.path ?? DENIED_PATH;
}

/**
 * Where to go after signing in: the route that asked for the session, when it is a route of a zone that
 * the role may enter; otherwise the home of the role. requested comes from the address bar, so it is
 * resolved as the browser would do it before it is compared ("/cliente/../..//site" is not in a zone).
 */
export function destinationAfterSignIn(roles: readonly Role[], requested: string | null): string {
  const home = homeOf(roles);
  if (!requested || !/^\/(?:cliente|comercio)(?:[/?#]|$)/.test(requested)) return home;
  const internal = 'http://internal.invalid';
  const url = URL.canParse(requested, internal) ? new URL(requested, internal) : undefined;
  if (url?.origin !== internal || !canEnter(roles, url.pathname)) return home;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Address of the sign-in screen that comes back to the given route. */
export function loginReturningTo(route: string): string {
  return `${LOGIN_PATH}?${new URLSearchParams({ [RETURN_PARAM]: route })}`;
}
