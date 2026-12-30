import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';
import { planStores, type SeedStore } from './plan';

const STORE = 'api::store.store';
const CATEGORY = 'api::category.category';
const PRODUCT = 'api::product.product';

/** Written with the stores, in the same transaction. While it exists, the content belongs to the editors. */
interface Marker {
  completedAt: string;
  /** Documents of the stores that use the demonstration tenant */
  demoStores: string[];
}

type Create = (uid: string, data: Record<string, unknown>, status?: 'published') => Promise<{ documentId: string }>;

/**
 * Loads the demonstration stores once. It is one transaction: if the process stops halfway there is nothing in
 * the database, and the next start loads everything. After that no start reads or changes the content again.
 */
export async function loadDemoStores(strapi: Core.Strapi, demoTenantId: string, testStoresFile?: string): Promise<void> {
  const markers = strapi.store({ type: 'app', name: 'catalog', key: 'seed' });
  const done = (await markers.get({})) as Marker | null;
  if (done) {
    await warnOfAnotherTenant(strapi, done, demoTenantId);
    return;
  }

  const stores = planStores(demoTenantId, testStoresFile);
  await strapi.db.transaction(async () => {
    const photos = new Map<string, number>();
    const demoStores: string[] = [];
    for (const [index, store] of stores.entries()) {
      const documentId = await loadStore(strapi, store, photos);
      if (store.tenantId === demoTenantId) demoStores.push(documentId);
      strapi.log.info(`Catalog seed: ${store.slug} ready to commit (${index + 1} of ${stores.length}).`);
    }
    await markers.set({ value: { completedAt: new Date().toISOString(), demoStores } satisfies Marker });
  });
  strapi.log.info(`Catalog seed: ${stores.length} stores loaded.`);
}

async function loadStore(strapi: Core.Strapi, store: SeedStore, photos: Map<string, number>): Promise<string> {
  const create: Create = (uid, data, status) => strapi.documents(uid as never).create({ data, status } as never) as never;

  const { categories, ...fields } = store;
  const { documentId } = await create(STORE, fields, 'published');
  // One after another: a transaction has a single connection
  for (const [position, { name, products }] of categories.entries()) {
    const category = await create(CATEGORY, { name, position, store: documentId });
    for (const { photo, ...product } of products) {
      if (!photos.has(photo)) photos.set(photo, await uploadPhoto(strapi, photo, product.name));
      await create(
        PRODUCT,
        { ...product, available: true, category: category.documentId, photo: photos.get(photo) },
        'published',
      );
    }
  }
  return documentId;
}

async function uploadPhoto(strapi: Core.Strapi, photo: string, alternativeText: string): Promise<number> {
  const filepath = join(strapi.dirs.app.root, 'src', 'seed', 'photos', `${photo}.webp`);
  const { size } = await stat(filepath);
  const [file] = await strapi
    .plugin('upload')
    .service('upload')
    .upload({
      data: { fileInfo: { name: `${photo}.webp`, alternativeText } },
      files: [{ filepath, originalFilename: `${photo}.webp`, mimetype: 'image/webp', size }],
    });
  return file.id;
}

async function warnOfAnotherTenant(strapi: Core.Strapi, { demoStores }: Marker, demoTenantId: string): Promise<void> {
  const others = await strapi.db.query(STORE).findMany({
    select: ['slug'],
    where: { documentId: { $in: demoStores }, publishedAt: null, tenantId: { $ne: demoTenantId } },
  });
  for (const { slug } of others) {
    strapi.log.warn(`The tenantId of ${slug} is not DEMO_TENANT_ID. It stays as it is: change it in the panel if it is wrong.`);
  }
}
