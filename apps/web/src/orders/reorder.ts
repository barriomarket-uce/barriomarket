import { type CartLine, cleanLines } from '../shop/cart';
import { type Menu, productsOf } from '../shop/catalog';
import type { Order } from './order';

/** What "Repetir pedido" can put in the cart, and the names of what the store cannot sell now. */
export function reorder(order: Order, menu: Menu): { lines: CartLine[]; missing: string[] } {
  const available = new Set(productsOf(menu).flatMap(({ id, available }) => (available ? id : [])));
  return {
    lines: cleanLines(order.lines.filter(({ productId }) => available.has(productId))),
    missing: [...new Set(order.lines.filter(({ productId }) => !available.has(productId)).map(({ name }) => name))],
  };
}
