import type { Order } from '../orders/order';
import { Observable } from '../state/observable';

const REPEAT_MS = 10_000;

/**
 * The orders that were paid while the app is open and nobody has attended yet. It rings when one arrives and
 * then every 10 s, until the order is opened, acted on or attended by another person.
 */
export class NewOrderAlert extends Observable<readonly string[]> {
  /** The ones that no longer ring, or never did because they were there when the app opened */
  private readonly known = new Set<string>();
  private hasStarted = false;
  /** The order whose panel is open */
  private looking: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly ring: () => void) {
    super([]);
  }

  /** The orders of the board, after each complete read. */
  see(orders: readonly Order[]): void {
    const paid = orders.filter(({ status }) => status === 'PAID').map(({ id }) => id);
    const arrived = paid.filter((id) => !this.known.has(id));
    arrived.forEach((id) => this.known.add(id));
    const waiting = this.getState().filter((id) => paid.includes(id));
    const unseen = this.hasStarted ? arrived.filter((id) => id !== this.looking) : [];
    this.update([...waiting, ...unseen], unseen.length > 0);
    this.hasStarted = true;
  }

  /** The panel of this order is open, or none is. */
  look(id: string | undefined): void {
    this.looking = id;
    if (id) this.attend(id);
  }

  /** The user acts on the order. */
  attend(id: string): void {
    this.update(
      this.getState().filter((other) => other !== id),
      false,
    );
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private update(ids: readonly string[], hasArrived: boolean): void {
    const before = this.getState();
    if (ids.length !== before.length || ids.some((id, index) => id !== before[index])) this.change(ids);
    if (ids.length === 0) return this.stop();
    if (hasArrived) {
      this.stop();
      this.ring();
    }
    this.timer ??= setInterval(this.ring, REPEAT_MS);
  }
}
