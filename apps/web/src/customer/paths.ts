export const SHOP_PATH = '/cliente';
export const CART_PATH = '/cliente/carrito';
export const CHECKOUT_PATH = '/cliente/confirmar';
export const ORDERS_PATH = '/cliente/pedidos';

/** The export has no dynamic routes: the id goes in the query, and the view too, so that a reload keeps it. */
export function orderPath(id: string, view?: 'detail'): string {
  return `/cliente/pedido?${new URLSearchParams({ id, ...(view && { vista: 'detalle' }) })}`;
}

/** Whether the address asks for the detail, although there is a map. */
export const wantsDetail = (query: { get(name: string): string | null }): boolean => query.get('vista') === 'detalle';
