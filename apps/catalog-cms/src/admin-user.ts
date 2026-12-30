import type { Core } from '@strapi/strapi';

/**
 * Creates the first administrator, only when there is none: a password changed in the panel stays. Without it,
 * Strapi would let the first visitor of the panel register as the administrator.
 */
export async function ensureAdministrator(strapi: Core.Strapi): Promise<void> {
  const users = strapi.service('admin::user') as unknown as {
    exists(): Promise<boolean>;
    create(user: Record<string, unknown>): Promise<unknown>;
  };
  if (await users.exists()) return;

  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env;
  if (!email || !password) {
    throw new Error('There is no administrator yet: ADMIN_EMAIL and ADMIN_PASSWORD are required to create it.');
  }
  const roles = strapi.service('admin::role') as unknown as { getSuperAdmin(): Promise<{ id: number }> };
  const { id } = await roles.getSuperAdmin();
  await users.create({
    email: email.toLowerCase(),
    firstname: 'Administrador',
    password,
    isActive: true,
    registrationToken: null,
    preferedLanguage: 'es',
    roles: [id],
  });
  strapi.log.info('Administrator created.');
}
