import { parseOrderId } from '../orders/order';

export const BOARD_PATH = '/comercio';
export const PRODUCTS_PATH = '/comercio/productos';
export const HISTORY_PATH = '/comercio/historial';

type Query = Pick<URLSearchParams, 'get'>;

/** The order whose panel is open: a reload keeps it. */
export const openOrderOf = (query: Query): string | undefined => parseOrderId(query.get('id'));

/** Address of the current screen with some values of the query changed; undefined takes one away. */
export function withQuery(changes: Record<string, string | undefined>): string {
  const query = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined) query.delete(name);
    else query.set(name, value);
  }
  return `${window.location.pathname}${query.size > 0 ? `?${query}` : ''}`;
}
