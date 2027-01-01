export const STORES_PATH = '/cliente';
export const STORE_PATH = '/cliente/tienda';
export const CART_PATH = '/cliente/carrito';
export const CHECKOUT_PATH = '/cliente/confirmar';
export const PAYMENT_PATH = '/cliente/pago';
export const ORDERS_PATH = '/cliente/pedidos';

interface Query {
  get(name: string): string | null;
}

/** The export has no dynamic routes: the store goes in the query, so that a reload keeps it. */
export const storePath = (slug: string): string => `${STORE_PATH}?${new URLSearchParams({ tienda: slug })}`;

export const slugIn = (query: Query): string | null => query.get('tienda');

/** The same with the id of an order, and with its view. */
export function orderPath(id: string, view?: 'detail'): string {
  return `/cliente/pedido?${new URLSearchParams({ id, ...(view && { vista: 'detalle' }) })}`;
}

/** Where an order is paid. */
export const paymentPath = (id: string): string => `${PAYMENT_PATH}?${new URLSearchParams({ id })}`;

/** Whether the address asks for the detail, although there is a map. */
export const wantsDetail = (query: Query): boolean => query.get('vista') === 'detalle';
