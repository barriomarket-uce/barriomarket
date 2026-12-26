import { type CartLine, cleanLines } from '../shop/cart';
import { findProduct } from '../shop/catalog';
import type { Order } from './order';

/** What "Repetir pedido" can put in the cart, and the names of what is no longer sold. */
export function reorder(order: Order): { lines: CartLine[]; missing: string[] } {
  return {
    lines: cleanLines(order.lines),
    missing: [...new Set(order.lines.filter(({ productId }) => !findProduct(productId)).map(({ name }) => name))],
  };
}
