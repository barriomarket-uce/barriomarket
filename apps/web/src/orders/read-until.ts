import type { Order } from './order';

/** The read side is a few hundred ms behind what already happened. Later, the normal reads of the screen take over. */
export const READ_SIDE_DELAYS_MS = [0, 300, 700, 1_000, 2_000];

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Reads an order after each delay until it is the expected one. Gives the last one that could be read. */
export async function readUntil(
  read: () => Promise<Order | undefined>,
  done: (order: Order) => boolean,
  delays: readonly number[],
): Promise<Order | undefined> {
  let last: Order | undefined;
  for (const delay of delays) {
    if (delay > 0) await pause(delay);
    last = (await read()) ?? last;
    if (last && done(last)) break;
  }
  return last;
}
