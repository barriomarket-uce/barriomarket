import { SessionEndedError } from '../api/errors';
import type { Order } from '../orders/order';
import { mergeOrders } from '../orders/order-list';
import { enteredAt } from '../orders/order-status';
import type { OrderFilter, OrderPage } from '../orders/orders-api';
import { Observable } from '../state/observable';
import { type PageVisibility, Poller } from '../state/poller';

/**
 * The statuses to read, in the order of the flow: an order that moves during the read can be read twice, but not
 * missed. order-query-service has no PREPARING: asking for it is a 400, so it is added here once it exists.
 */
const STATUSES = ['CREATED', 'PAID', 'ACCEPTED', 'READY_FOR_PICKUP', 'ASSIGNED'] as const;
type BoardStatus = (typeof STATUSES)[number];

const PAGE_SIZE = 100;
/** For each status. The API gives the newest first, so what does not fit are the oldest */
const MAX_PAGES = 5;
export const MAX_PER_STATUS = PAGE_SIZE * MAX_PAGES;

export type Column = 'new' | 'preparing' | 'ready';

const COLUMNS: Record<string, Column> = {
  CREATED: 'new',
  PAID: 'new',
  ACCEPTED: 'preparing',
  PREPARING: 'preparing',
  READY_FOR_PICKUP: 'ready',
  ASSIGNED: 'ready',
};

/** Where an order is on the board. Undefined once the courier has it, or when it is over. */
const columnOf = (status: string): Column | undefined => (Object.hasOwn(COLUMNS, status) ? COLUMNS[status] : undefined);

export interface BoardState {
  /** loading: nothing to show yet. failed: neither, and the last read failed */
  status: 'loading' | 'failed' | 'ready';
  orders: readonly Order[];
  /** The columns with more orders than the ones that were read */
  incomplete: readonly Column[];
  /** When the orders shown were read */
  readAt?: Date;
  /** The last reads failed; the orders shown are the previous ones */
  stale: boolean;
}

interface Snapshot {
  orders: Order[];
  incomplete: Column[];
}

/** The orders that the store has to attend, read again and again while the app is open, also in a hidden tab. */
export class OrderBoard extends Observable<BoardState> {
  private readonly poller: Poller<Snapshot>;
  /** Read somewhere else while a snapshot is on its way: the snapshot may have an older version of them */
  private readonly meanwhile = new Map<string, Order>();

  constructor(
    private readonly list: (filter: OrderFilter, signal: AbortSignal) => Promise<OrderPage>,
    visibility?: PageVisibility,
  ) {
    super({ status: 'loading', orders: [], incomplete: [], stale: false });
    this.poller = new Poller(
      {
        read: (signal) => this.read(signal),
        accept: (snapshot) => this.accept(snapshot),
        fail: (error) => this.fail(error),
        everyMs: 5_000,
        everyMsHidden: 15_000,
      },
      visibility,
    );
  }

  start(): void {
    this.poller.start();
  }

  stop(): void {
    this.poller.stop();
  }

  async refresh(): Promise<void> {
    await this.poller.refresh();
  }

  find(id: string): Order | undefined {
    return this.getState().orders.find((order) => order.id === id);
  }

  /** Takes an order that was read somewhere else, so that the board does not wait for its next read. */
  apply(order: Order): void {
    this.meanwhile.set(order.id, order);
    const state = this.getState();
    if (state.status === 'ready') this.change({ ...state, orders: onBoard(mergeOrders(state.orders, [order])) });
  }

  /** One status after another. If one fails the whole snapshot fails: half a board would hide orders. */
  private async read(signal: AbortSignal): Promise<Snapshot> {
    this.meanwhile.clear();
    let orders: Order[] = [];
    const incomplete = new Set<Column>();
    for (const status of STATUSES) {
      const { read, hasMore } = await this.readStatus(status, signal);
      // With the same version the later read wins: ASSIGNED keeps the version of READY_FOR_PICKUP
      orders = mergeOrders(orders, read);
      const column = columnOf(status);
      if (hasMore && column) incomplete.add(column);
    }
    return { orders, incomplete: [...incomplete] };
  }

  private async readStatus(status: BoardStatus, signal: AbortSignal): Promise<{ read: Order[]; hasMore: boolean }> {
    const read: Order[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { orders, nextCursor } = await this.list({ status, limit: PAGE_SIZE, cursor }, signal);
      read.push(...orders);
      cursor = nextCursor;
      if (cursor === undefined) break;
    }
    return { read, hasMore: cursor !== undefined };
  }

  private accept(snapshot: Snapshot): Snapshot {
    const orders = onBoard(mergeOrders([...this.meanwhile.values()], snapshot.orders));
    this.change({ status: 'ready', orders, incomplete: snapshot.incomplete, readAt: new Date(), stale: false });
    return snapshot;
  }

  private fail(error: unknown): 'back-off' | 'stop' {
    // The sign-in screen is on its way
    if (error instanceof SessionEndedError) return 'stop';
    const state = this.getState();
    this.change(state.status === 'ready' ? { ...state, stale: true } : { ...state, status: 'failed' });
    return 'back-off';
  }
}

const onBoard = (orders: Order[]) => orders.filter(({ status }) => columnOf(status) !== undefined);

const waitingSince = (order: Order) => enteredAt(order)?.getTime() ?? 0;

export interface BoardColumns {
  /** PAID: the store has to answer */
  toAccept: Order[];
  /** CREATED: nothing to do until the payment */
  unpaid: Order[];
  preparing: Order[];
  ready: Order[];
}

/** The oldest first: the one that entered its status earlier. */
export function columnsOf(orders: readonly Order[]): BoardColumns {
  const sorted = [...orders].sort((a, b) => waitingSince(a) - waitingSince(b));
  const inColumn = (column: Column) => sorted.filter(({ status }) => columnOf(status) === column);
  return {
    toAccept: sorted.filter(({ status }) => status === 'PAID'),
    unpaid: sorted.filter(({ status }) => status === 'CREATED'),
    preparing: inColumn('preparing'),
    ready: inColumn('ready'),
  };
}
