import type { Core } from '@strapi/strapi';
import { ensureAdministrator } from './admin-user';
import { loadDemoStores } from './seed/load';
import { demoTenantId } from './settings';
import { validateDocuments } from './validation/middleware';

export default {
  register({ strapi }: { strapi: Core.Strapi }) {
    // Fails here, before the database is touched
    demoTenantId(process.env);
    validateDocuments(strapi);
  },

  /** Strapi opens the port after this, so nobody can edit while the stores load. */
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await ensureAdministrator(strapi);
    await loadDemoStores(strapi, demoTenantId(process.env));
  },
};
