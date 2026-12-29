import { factories } from '@strapi/strapi';

/** Read only, and never anonymous: there is no public role, so a request needs an API token. */
export default factories.createCoreRouter('api::product.product', { only: ['find', 'findOne'] });
