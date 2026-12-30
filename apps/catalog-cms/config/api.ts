import type { Core } from '@strapi/strapi';

const config: Core.Config.Api = {
  rest: { defaultLimit: 25, maxLimit: 100, withCount: true, strictParams: true },
  // strictRelations: a category needs its store, and a published product its category
  documents: { strictParams: true, strictRelations: true },
};

export default config;
