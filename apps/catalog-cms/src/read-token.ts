import type { Core } from '@strapi/strapi';

const NAME = 'catalog-service';
const TOKEN_UID = 'admin::api-token';
export const READ_ACTIONS = ['store', 'category', 'product'].flatMap((type) => [
  `api::${type}.${type}.find`,
  `api::${type}.${type}.findOne`,
]);

interface StoredToken {
  id: number;
  name: string;
  type: string;
  permissions: string[];
  expiresAt: string | null;
}

/** The internal service of Strapi behind Settings > API Tokens. It has no published types. */
interface ApiTokenService {
  hash(accessKey: string): string;
  getByAccessKey(hash: string): Promise<StoredToken | null>;
  getByName(name: string): Promise<StoredToken | null>;
  create(token: object): Promise<{ id: number }>;
  revoke(id: number): Promise<unknown>;
}

/**
 * Registers the token of catalog-service, which can only read stores, categories and products. Strapi creates its
 * tokens with a random value, and ours comes from the environment: the token is created as the panel does, and then
 * its hash is replaced. This depends on the inside of Strapi, so test/integration/catalog-link.test.ts checks it
 * against the real one.
 */
export async function registerReadToken(strapi: Core.Strapi, value: string): Promise<void> {
  const tokens = strapi.service('admin::api-token-content-api') as unknown as ApiTokenService;
  const accessKey = tokens.hash(value);
  if (isOurs(await tokens.getByAccessKey(accessKey))) return;

  await strapi.db.transaction(async () => {
    const previous = await tokens.getByName(NAME);
    if (previous) await tokens.revoke(previous.id);
    const { id } = await tokens.create({
      name: NAME,
      description: 'Lectura del catálogo publicado. Lo crea Strapi al arrancar: no lo cambies aquí.',
      kind: 'content-api',
      type: 'custom',
      permissions: READ_ACTIONS,
      lifespan: null,
    });
    // Without the encrypted copy, or the panel would show the random value, which no longer works
    await strapi.db.query(TOKEN_UID).update({ where: { id }, data: { accessKey, encryptedKey: null } });
  });
  strapi.log.info('Read token of catalog-service registered.');
}

function isOurs(token: StoredToken | null): boolean {
  return (
    token?.name === NAME &&
    token.type === 'custom' &&
    token.expiresAt === null &&
    [...token.permissions].sort().join() === [...READ_ACTIONS].sort().join()
  );
}
