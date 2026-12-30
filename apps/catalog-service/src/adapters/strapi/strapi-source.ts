import type { PublishedDocuments } from '../../domain/catalog.js';
import { toMoney } from '../../domain/money.js';
import { DAYS, type WeeklySchedule } from '../../domain/schedule.js';
import type { CatalogSource, PhotoFile } from '../../ports/catalog-source.js';

/** The most that Strapi gives at once (config/api.ts of catalog-cms). */
const PAGE_SIZE = 100;
/** For the whole read of the catalog, and to get a photo. */
const TIMEOUT_MS = 2000;
const PHOTO_URL = /^\/uploads\/([\w-][\w.-]*\.(?:webp|jpe?g|png|avif))$/i;

const QUERIES = {
  stores: 'populate[location]=true&populate[schedule][populate]=*',
  categories: 'populate[store][fields][0]=slug',
  products: 'populate[category][fields][0]=name&populate[photo][fields][0]=url&populate[photo][fields][1]=updatedAt',
};

interface Document {
  documentId: string;
}
interface StrapiStore extends Document {
  slug: string;
  tenantId: string;
  name: string;
  description?: string | null;
  neighbourhood?: string | null;
  location: { lat: number; lon: number };
  deliveryFee: number | string;
  schedule: Partial<Record<(typeof DAYS)[number], { opensAt: string; closesAt: string }[] | null>>;
}
interface StrapiCategory extends Document {
  name: string;
  position: number;
  store?: Document | null;
}
interface StrapiProduct extends Document {
  sku: string;
  name: string;
  description?: string | null;
  price: number | string;
  available: boolean;
  category?: Document | null;
  photo?: { url: string; updatedAt: string } | null;
}

/** The REST API of Strapi, which only gives the published versions. */
export class StrapiSource implements CatalogSource {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = TIMEOUT_MS,
  ) {}

  async load(): Promise<PublishedDocuments> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    const [stores, categories, products] = await Promise.all([
      this.readAll<StrapiStore>('stores', signal),
      this.readAll<StrapiCategory>('categories', signal),
      this.readAll<StrapiProduct>('products', signal),
    ]);
    return {
      stores: stores.map((store) => ({
        id: store.documentId,
        slug: store.slug,
        tenantId: store.tenantId,
        name: store.name,
        description: store.description || null,
        neighbourhood: store.neighbourhood || null,
        location: { lat: store.location.lat, lon: store.location.lon },
        deliveryFee: toMoney(store.deliveryFee),
        schedule: Object.fromEntries(
          DAYS.map((day) => [day, (store.schedule[day] ?? []).map(({ opensAt, closesAt }) => ({ opensAt, closesAt }))]),
        ) as unknown as WeeklySchedule,
      })),
      categories: categories.map(({ documentId, name, position, store }) => ({
        id: documentId,
        name,
        position,
        storeId: store?.documentId ?? null,
      })),
      products: products.map((product) => ({
        sku: product.sku,
        name: product.name,
        description: product.description || null,
        price: toMoney(product.price),
        available: product.available,
        photo: photoOf(product.photo),
        categoryId: product.category?.documentId ?? null,
      })),
    };
  }

  async photo(file: string): Promise<PhotoFile | null> {
    const response = await fetch(new URL(`/uploads/${encodeURIComponent(file)}`, this.baseUrl), {
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (response.ok && response.body) {
      const length = Number(response.headers.get('content-length'));
      return { body: response.body as ReadableStream<Uint8Array>, length: length > 0 ? length : null };
    }
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error(`Strapi answered ${response.status} to a photo`);
  }

  private async readAll<Item extends Document>(type: keyof typeof QUERIES, signal: AbortSignal): Promise<Item[]> {
    const items: Item[] = [];
    for (let page = 1, pages = 1; page <= pages; page += 1) {
      const query = `${QUERIES[type]}&sort=documentId&pagination[page]=${page}&pagination[pageSize]=${PAGE_SIZE}`;
      const response = await fetch(new URL(`/api/${type}?${query}`, this.baseUrl), {
        headers: { Authorization: `Bearer ${this.token}` },
        redirect: 'error',
        signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Strapi answered ${response.status} to ${type}`);
      }
      const { data, meta } = (await response.json()) as { data: Item[]; meta: { pagination: { pageCount: number } } };
      items.push(...data);
      pages = meta.pagination.pageCount;
    }
    return items;
  }
}

function photoOf(photo: StrapiProduct['photo']): { file: string; version: string } | null {
  const file = photo && PHOTO_URL.exec(photo.url)?.[1];
  return file ? { file, version: Date.parse(photo.updatedAt).toString(36) } : null;
}
