import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PublishedDocuments } from '../../src/domain/catalog.js';

/** ok, or it accepts the connection and never answers, or it answers 500. */
type Mode = 'ok' | 'hang' | 'error';

/** The REST API of Strapi, with what the service reads. */
export class FakeStrapi {
  mode: Mode = 'ok';
  /** Reads of the whole catalog. */
  reads = 0;
  photos = 0;
  /** While it is set, the answers wait, with the content of the moment of the request. */
  gate?: Promise<void>;
  private server?: Server;
  private readonly hanging = new Set<ServerResponse>();

  constructor(
    public documents: PublishedDocuments,
    private readonly token: string,
  ) {}

  async start(): Promise<string> {
    this.server = createServer((request, response) => {
      const url = new URL(request.url ?? '', 'http://strapi');
      if (url.pathname === '/api/stores') this.reads += 1;
      if (this.mode === 'hang') return void this.hanging.add(response);
      if (this.mode === 'error') return void response.writeHead(500).end();
      if (url.pathname.startsWith('/uploads/')) {
        this.photos += 1;
        return void response.writeHead(200, { 'content-type': 'image/webp', 'content-length': 5 }).end('photo');
      }
      if (request.headers.authorization !== `Bearer ${this.token}`) return void response.writeHead(401).end();
      const items = this.items(url.pathname);
      const size = Math.min(Number(url.searchParams.get('pagination[pageSize]') ?? 25), 100);
      const page = Number(url.searchParams.get('pagination[page]') ?? 1);
      const body = JSON.stringify({
        data: items.slice((page - 1) * size, page * size),
        meta: { pagination: { page, pageSize: size, pageCount: Math.ceil(items.length / size), total: items.length } },
      });
      void (this.gate ?? Promise.resolve()).then(() => response.writeHead(200, { 'content-type': 'application/json' }).end(body));
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** Answers what was hanging, too late. */
  recover(): void {
    this.mode = 'ok';
    for (const response of this.hanging) response.destroy();
    this.hanging.clear();
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  private items(path: string): object[] {
    const { stores, categories, products } = this.documents;
    if (path === '/api/stores') return stores.map(({ id, ...store }) => ({ documentId: id, ...store, deliveryFee: Number(store.deliveryFee) }));
    if (path === '/api/categories') return categories.map(({ id, storeId, ...category }) => ({ documentId: id, ...category, store: storeId && { documentId: storeId } }));
    return products.map(({ categoryId, photo, price, ...product }) => ({
      documentId: `product-${product.sku}`,
      ...product,
      price: Number(price),
      category: categoryId && { documentId: categoryId },
      photo: photo && { url: `/uploads/${photo.file}`, updatedAt: '2026-12-29T10:00:00.000Z' },
    }));
  }
}
