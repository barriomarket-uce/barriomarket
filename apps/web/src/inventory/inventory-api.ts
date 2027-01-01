import type { ApiClient } from '../api/api-client';
import { parseUuid } from '../api/uuid';

const TIMEOUT_MS = 10_000;

/** The stock of a product, as its store sees it. */
export interface StockLevel {
  sku: string;
  /** Units that are not set aside. None of them is sold while soldOut is true */
  available: number;
  /** Set aside for orders that are not paid yet */
  reserved: number;
  soldOut: boolean;
  /** In UTC, with every digit of the server and always as many: two of them are compared as texts */
  updatedAt: string;
}

/** What is left for a customer, by SKU: undefined is more than a few. A product that is missing cannot be bought. */
export type UnitsLeft = ReadonlyMap<string, number | undefined>;

/** The answer is not the one of the contract. */
export class InvalidStockError extends Error {
  override name = 'InvalidStockError';
}

const DATE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/;

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (typeof value === 'object' && value !== null ? (value as Raw) : {});
const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;
const isSku = (value: unknown): value is string => typeof value === 'string' && value !== '';

export function parseLevel(body: unknown): StockLevel {
  const { sku, available, reserved, soldOut, updatedAt } = raw(body);
  // A Date would lose the microseconds, and the server writes only the digits that it needs
  const date = DATE.exec(String(updatedAt));
  if (!isSku(sku) || !isCount(available) || !isCount(reserved) || typeof soldOut !== 'boolean' || !date) {
    throw new InvalidStockError('Without a valid stock');
  }
  return { sku, available, reserved, soldOut, updatedAt: `${date[1]}.${(date[2] ?? '').padEnd(9, '0')}` };
}

function itemsOf(body: unknown): unknown[] {
  const { items } = raw(body);
  if (!Array.isArray(items)) throw new InvalidStockError('Without items');
  return items;
}

export function parseUnitsLeft(body: unknown): UnitsLeft {
  return new Map(
    itemsOf(body).map((item) => {
      const { sku, unitsLeft } = raw(item);
      if (!isSku(sku) || !(unitsLeft === undefined || isCount(unitsLeft))) throw new InvalidStockError('Without valid units');
      return [sku, unitsLeft];
    }),
  );
}

/** inventory-service, behind Kong. The store of a merchant comes from the token. */
export class InventoryApi {
  constructor(private readonly api: Pick<ApiClient, 'request'>) {}

  async stock(signal?: AbortSignal): Promise<StockLevel[]> {
    return itemsOf(await this.read('/api/v1/inventory', signal)).map(parseLevel);
  }

  /** expected: the available units that the user saw. With others, the server changes nothing and answers 409. */
  setAvailable(sku: string, available: number, expected: number): Promise<StockLevel> {
    return this.put(sku, '', { available, expectedAvailable: expected });
  }

  setSoldOut(sku: string, soldOut: boolean): Promise<StockLevel> {
    return this.put(sku, '/sold-out', { soldOut });
  }

  /** For a customer, of any store. */
  async unitsLeft(tenantId: string): Promise<UnitsLeft> {
    const id = parseUuid(tenantId);
    if (!id) throw new InvalidStockError('Not a store');
    return parseUnitsLeft(await this.read(`/api/v1/inventory/stores/${id}/availability`));
  }

  private async read(path: string, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await this.api.request(path, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    return response.json();
  }

  private async put(sku: string, path: string, body: object): Promise<StockLevel> {
    const response = await this.api.request(`/api/v1/inventory/${encodeURIComponent(sku)}${path}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return parseLevel(await response.json());
  }
}
