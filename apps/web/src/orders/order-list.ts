import { SessionEndedError } from '../api/errors';
import { Observable } from '../state/observable';
import type { Order } from './order';
import type { OrderPage } from './orders-api';

export interface OrderListState {
  /** loading: nothing to show yet. failed: the first read failed */
  status: 'loading' | 'failed' | 'ready';
  orders: readonly Order[];
  nextCursor?: string;
  busy?: 'refresh' | 'more' | 'reload';
  /** The last request failed; the orders shown are the previous ones */
  stale: boolean;
}

/** Adds a page. An order that is in both appears once, with its newest version, in the place it had. */
export function mergeOrders(shown: readonly Order[], page: readonly Order[]): Order[] {
  const merged = new Map(shown.map((order) => [order.id, order]));
  for (const order of page) {
    const old = merged.get(order.id);
    if (!old || order.version >= old.version) merged.set(order.id, order);
  }
  return [...merged.values()];
}

const createdAt = (order: Order) => order.dates.createdAt?.getTime() ?? 0;
const newestFirst = (a: Order, b: Order) => createdAt(b) - createdAt(a);

/** Orders of the user, newest first, by pages. */
export class OrderList extends Observable<OrderListState> {
  constructor(private readonly list: (cursor?: string) => Promise<OrderPage>) {
    super({ status: 'loading', orders: [], stale: false });
  }

  /** Reads the first page again. The older pages already shown stay. */
  async refresh(): Promise<void> {
    await this.run('refresh', undefined, (page, shown) => {
      const known = new Set(shown.orders.map(({ id }) => id));
      // Nothing in common: there may be orders in between, so it starts again from the newest page
      if (!page.orders.some(({ id }) => known.has(id))) return page;
      const orders = mergeOrders(shown.orders, page.orders).sort(newestFirst);
      return { orders, nextCursor: shown.nextCursor };
    });
  }

  async more(): Promise<void> {
    const { nextCursor } = this.getState();
    if (nextCursor === undefined) return;
    await this.run('more', nextCursor, (page, shown) => ({ orders: mergeOrders(shown.orders, page.orders), nextCursor: page.nextCursor }));
  }

  /** Starts again from the first page: an order that no longer matches the filter leaves the list. */
  async reload(): Promise<void> {
    await this.run('reload', undefined, (page, shown) => {
      const read = new Set(page.orders.map(({ id }) => id));
      const known = shown.orders.filter(({ id }) => read.has(id));
      return { orders: mergeOrders(known, page.orders).sort(newestFirst), nextCursor: page.nextCursor };
    });
  }

  /** Takes an order that was read somewhere else, if it is in the list. */
  apply(order: Order): void {
    const state = this.getState();
    if (state.orders.some(({ id }) => id === order.id)) this.change({ ...state, orders: mergeOrders(state.orders, [order]) });
  }

  private async run(
    busy: 'refresh' | 'more' | 'reload',
    cursor: string | undefined,
    join: (page: OrderPage, shown: OrderListState) => OrderPage,
  ): Promise<void> {
    const before = this.getState();
    if (before.busy) return;
    this.change({ ...before, status: before.status === 'failed' ? 'loading' : before.status, busy });
    try {
      this.change({ status: 'ready', stale: false, ...join(await this.list(cursor), this.getState()) });
    } catch (error) {
      // The sign-in screen is on its way
      if (error instanceof SessionEndedError) return;
      this.change({ ...this.getState(), status: before.status === 'ready' ? 'ready' : 'failed', busy: undefined, stale: true });
    }
  }
}
