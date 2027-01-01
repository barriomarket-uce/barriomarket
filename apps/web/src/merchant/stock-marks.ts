import { Observable } from '../state/observable';
import type { StoreActionRecord } from './store-actions';
import type { StockChange, StoreStock } from './store-stock';

export interface MarkedProduct {
  sku: string;
  name: string;
  /** Missing until it is known */
  result?: 'done' | 'failed';
}

/** The products that the store marks as sold out when it rejects or cancels an order, by order. */
export class StockMarks extends Observable<ReadonlyMap<string, readonly MarkedProduct[]>> {
  constructor(private readonly stock: Pick<StoreStock, 'setSoldOut' | 'dismiss'>) {
    super(new Map());
  }

  /** The order does not wait for it, nor the other way round. A product that is already marked is not sent again. */
  async mark(orderId: string, products: readonly Omit<MarkedProduct, 'result'>[]): Promise<void> {
    const known = this.getState().get(orderId) ?? [];
    const missing = products.filter(({ sku }) => !known.some((other) => other.sku === sku && other.result !== 'failed'));
    this.set(orderId, [...known.filter(({ sku }) => !missing.some((other) => other.sku === sku)), ...missing.map(({ sku, name }) => ({ sku, name }))]);
    await Promise.all(
      missing.map(async ({ sku }) => {
        const result = (await this.stock.setSoldOut(sku, true)) ? 'done' : 'failed';
        // It is said next to the order
        if (result === 'failed') this.stock.dismiss(sku);
        const now = this.getState().get(orderId) ?? [];
        this.set(orderId, now.map((product) => (product.sku === sku ? { ...product, result } : product)));
      }),
    );
  }

  /** The user has read it. */
  dismiss(orderId: string): void {
    this.set(orderId, []);
  }

  private set(orderId: string, products: readonly MarkedProduct[]): void {
    const marks = new Map(this.getState());
    if (products.length > 0) marks.set(orderId, products);
    else marks.delete(orderId);
    this.change(marks);
  }
}

const together = new Intl.ListFormat('es', { type: 'conjunction' });
const namesOf = (products: readonly MarkedProduct[]) => together.format(products.map(({ name }) => name));

/** What happened with the order, when it is still there. */
function orderText({ action, state, order }: StoreActionRecord): string | undefined {
  if (state.step !== 'failed' || (action !== 'reject' && action !== 'cancel')) return undefined;
  // Somebody else did it
  if (order.status === 'REJECTED' || order.status === 'CANCELLED') return undefined;
  const verb = action === 'reject' ? 'rechazó' : 'canceló';
  return state.reason === 'unchecked' ? `No sabemos si el pedido se ${verb}` : `El pedido no se ${verb}`;
}

/**
 * What the store must know of the products: the ones that could not be marked, and the ones that were marked although
 * their order was not closed. Undefined when everything went as expected.
 */
export function marksText(
  products: readonly MarkedProduct[],
  record: StoreActionRecord | undefined,
  changes: ReadonlyMap<string, StockChange>,
): string | undefined {
  const done = products.filter(({ result }) => result === 'done');
  const failed = products.filter(({ result }) => result === 'failed');
  const unknown = products.filter(({ sku, result }) => result === undefined && changes.get(sku)?.step === 'unchecked');
  const order = record && orderText(record);
  const texts = [
    order && done.length > 0 && `${order}, pero ${namesOf(done)} ${done.length === 1 ? 'quedó agotado' : 'quedaron agotados'}.`,
    failed.length > 0 && `No pudimos marcar agotado ${namesOf(failed)}. Hazlo en Productos.`,
    unknown.length > 0 && `No sabemos si ${namesOf(unknown)} ${unknown.length === 1 ? 'quedó agotado' : 'quedaron agotados'}. Revísalo en Productos.`,
  ];
  return texts.filter(Boolean).join(' ') || undefined;
}
