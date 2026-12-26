import { SessionEndedError } from '../api/errors';
import { Observable } from '../state/observable';
import type { Order } from './order';
import type { OrderPage } from './orders-api';

export interface OrderListState {
  /** loading: nothing to show yet. failed: the first read failed */
  status: 'loading' | 'failed' | 'ready';
  orders: readonly Order[];
  nextCursor?: string;
  busy?: 'refresh' | 'more';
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
      const orders = mergeOrders(shown.orders, page.orders).sort((a, b) => createdAt(b) - createdAt(a));
      return { orders, nextCursor: shown.nextCursor };
    });
  }

  async more(): Promise<void> {
    const { nextCursor } = this.getState();
    if (nextCursor === undefined) return;
    await this.run('more', nextCursor, (page, shown) => ({ orders: mergeOrders(shown.orders, page.orders), nextCursor: page.nextCursor }));
  }

  private async run(
    busy: 'refresh' | 'more',
    cursor: string | undefined,
    join: (page: OrderPage, shown: OrderListState) => OrderPage,
  ): Promise<void> {
    const before = this.getState();
    if (before.busy) return;
    this.change({ ...before, status: before.status === 'failed' ? 'loading' : before.status, busy });
    try {
      this.change({ status: 'ready', stale: false, ...join(await this.list(cursor), before) });
    } catch (error) {
      // The sign-in screen is on its way
      if (error instanceof SessionEndedError) return;
      this.change({ ...before, status: before.status === 'ready' ? 'ready' : 'failed', busy: undefined, stale: true });
    }
  }
}
