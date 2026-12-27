import type { Order } from '../orders/order';
import { columnsOf } from './order-board';

const REPEAT_MS = 10_000;

/** The paid orders that nobody is attending right now, the oldest first. */
export const ordersToAttend = (orders: readonly Order[], isAttended: (order: Order) => boolean): Order[] =>
  columnsOf(orders).toAccept.filter((order) => !isAttended(order));

/** Rings when an order enters the list and then every 10 s, with one timer for all, until the list is empty. */
export class NewOrderAlert {
  private waiting: readonly string[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly ring: () => void) {}

  /** The whole list, each time that it may have changed. The same list does not move the next sound. */
  update(ids: readonly string[]): void {
    const hasEntered = ids.some((id) => !this.waiting.includes(id));
    this.waiting = ids;
    if (ids.length === 0) return this.stop();
    if (!hasEntered) return;
    clearInterval(this.timer);
    this.timer = setInterval(this.ring, REPEAT_MS);
    this.ring();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.waiting = [];
  }
}
