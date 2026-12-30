import type { Core } from '@strapi/strapi';
import { ensureAdministrator } from './admin-user';
import { ChangeNotifier, notifyChanges } from './change-notice';
import { registerReadToken } from './read-token';
import { loadDemoStores } from './seed/load';
import { catalogServiceLink, demoTenantId, testStoresFile } from './settings';
import { validateDocuments } from './validation/middleware';

export default {
  register({ strapi }: { strapi: Core.Strapi }) {
    // Fails here, before the database is touched
    demoTenantId(process.env);
    catalogServiceLink(process.env);
    validateDocuments(strapi);
  },

  /** Strapi opens the port after this, so nobody can edit while the stores load. */
  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await ensureAdministrator(strapi);
    await loadDemoStores(strapi, demoTenantId(process.env), testStoresFile(process.env));
    const link = catalogServiceLink(process.env);
    await registerReadToken(strapi, link.readToken);
    notifyChanges(strapi, new ChangeNotifier(link, strapi.log));
  },
};
