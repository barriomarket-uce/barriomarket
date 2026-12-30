// The price of one product, changed with the requests that the panel of Strapi makes.
import type { PriceEditor } from './measure.js';

const TIMEOUT_MS = 15_000;
const PRODUCTS = '/content-manager/collection-types/api::product.product';

interface Draft {
  documentId: string;
  price: number;
  /** published, modified (the draft has other changes) or draft. */
  status: string;
}

export class StrapiEditor implements PriceEditor {
  private constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly sku: string,
    private documentId = '',
  ) {}

  /** The errors never have the password or the token. */
  static async signIn(url: string, email: string, password: string, sku: string): Promise<StrapiEditor> {
    const response = await fetch(`${url}/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`The sign-in of Strapi returned ${response.status}`);
    const { data } = (await response.json()) as { data: { token: string } };
    const editor = new StrapiEditor(url, data.token, sku);
    editor.documentId = (await editor.find()).documentId;
    return editor;
  }

  async current(): Promise<string> {
    const { price, status } = await this.find();
    if (status !== 'published') throw new Error(`${this.sku} is "${status}" in Strapi and not "published": publish or discard its draft first`);
    return Number(price).toFixed(2);
  }

  async publish(price: string): Promise<void> {
    await this.request('POST', `${PRODUCTS}/${this.documentId}/actions/publish`, { price: Number(price) });
  }

  private async find(): Promise<Draft> {
    const { results } = (await this.request('GET', `${PRODUCTS}?filters[sku][$eq]=${encodeURIComponent(this.sku)}`)) as { results: Draft[] };
    if (results.length !== 1) throw new Error(`Strapi has ${results.length} products with the SKU ${this.sku}`);
    return results[0] as Draft;
  }

  private async request(method: string, path: string, body?: object): Promise<unknown> {
    const response = await fetch(`${this.url}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Strapi returned ${response.status} to ${method} ${path.split('?')[0]}`);
    return response.json();
  }
}
