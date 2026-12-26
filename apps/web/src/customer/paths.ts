export const SHOP_PATH = '/cliente';
export const CART_PATH = '/cliente/carrito';
export const CHECKOUT_PATH = '/cliente/confirmar';
export const ORDERS_PATH = '/cliente/pedidos';

/** The export has no dynamic routes: the id goes in the query. */
export function orderPath(id: string): string {
  return `/cliente/pedido?${new URLSearchParams({ id })}`;
}
