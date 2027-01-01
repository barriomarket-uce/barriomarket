'use client';

import { createContext, type ReactNode, useContext, useState } from 'react';
import { InventoryApi } from '../inventory/inventory-api';
import { OrdersApi } from '../orders/orders-api';
import { PaymentApi } from '../payment/payment-api';
import { useApi, useSession } from '../session/app-session';
import { Availability, unitsLeftOf } from '../shop/availability';
import { Cart, type CartLine, MAX_QUANTITY } from '../shop/cart';
import type { Product, StoreRef } from '../shop/catalog';
import { CatalogApi } from '../shop/catalog-api';
import { Catalog, findStore } from '../shop/catalog-reader';
import { Checkout } from '../shop/checkout';
import { AttemptStore } from '../shop/order-attempt';
import { Toast, type ToastMessage } from '../ui/toast';
import { type CartChange, ChangeStoreDialog } from './change-store-dialog';
import { unitsLeftText } from './units-left';

interface Customer {
  orders: OrdersApi;
  payments: PaymentApi;
  catalog: Catalog;
  availability: Availability;
  cart: Cart;
  checkout: Checkout;
  /** Adds a product. If the cart is of another store, it asks first */
  addToCart: (store: StoreRef, product: Product, quantity?: number) => void;
  /** Starts the cart again with the lines of an order. If there is a cart, it asks first. done: once they are there */
  repeatInCart: (store: StoreRef, lines: readonly CartLine[], done: () => void) => void;
  showToast: (message: ToastMessage) => void;
  /** Something about the cart that stays until the user closes it */
  cartNotice?: string;
  setCartNotice: (notice?: string) => void;
}

const CustomerContext = createContext<Customer | undefined>(undefined);

/** What the screens of the customer share. It is above them, so changing the screen loses nothing. */
export function CustomerProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const { state } = useSession();
  const username = state.status === 'signed-in' ? state.user.username : '';
  const [services] = useState(() => {
    const orders = new OrdersApi(api);
    const catalog = new Catalog(new CatalogApi(api));
    const inventory = new InventoryApi(api);
    const availability = new Availability((tenantId) => inventory.unitsLeft(tenantId));
    const cart = new Cart(window.sessionStorage, username);
    const checkout = new Checkout((order, key) => orders.create(order, key), cart, new AttemptStore(window.sessionStorage, username));
    return { orders, payments: new PaymentApi(api), catalog, availability, cart, checkout };
  });
  const { cart, catalog, availability } = services;
  const [toast, setToast] = useState<ToastMessage>();
  const [cartNotice, setCartNotice] = useState<string>();
  const [change, setChange] = useState<CartChange>();

  function ask(adding: CartChange['adding'], store: StoreRef, run: () => void) {
    // The name does not change while the user reads the question
    const from = findStore(catalog.getState(), cart.getState().store?.tenantId);
    setChange({ adding, sameStore: cart.accepts(store), from: from.status === 'known' ? from.store.name : undefined, run });
  }

  function addToCart(store: StoreRef, { id, name }: Product, quantity = 1) {
    if (cart.quantityOf(id) >= MAX_QUANTITY) return setToast({ text: `El máximo es ${MAX_QUANTITY} por producto` });
    const left = unitsLeftOf(availability.getState(), store.tenantId, id);
    if (left !== undefined && (cart.accepts(store) ? cart.quantityOf(id) : 0) + quantity > left) {
      return setToast({ text: left === 0 ? `${name} se agotó` : `${unitsLeftText(left, 'Solo ')} de ${name}` });
    }
    const added = { text: `Agregado: ${name}` };
    if (cart.add(store, id, quantity)) return setToast(added);
    ask('product', store, () => {
      cart.replace(store, [{ productId: id, quantity }]);
      setCartNotice(undefined);
      setToast(added);
    });
  }

  function repeatInCart(store: StoreRef, lines: readonly CartLine[], done: () => void) {
    const fill = () => {
      cart.replace(store, lines);
      done();
    };
    if (cart.getState().store) ask('order', store, fill);
    else fill();
  }

  return (
    <CustomerContext value={{ ...services, addToCart, repeatInCart, showToast: setToast, cartNotice, setCartNotice }}>
      {children}
      {change && <ChangeStoreDialog change={change} onClose={() => setChange(undefined)} />}
      <Toast message={toast} onDone={() => setToast(undefined)} />
    </CustomerContext>
  );
}

export function useCustomer(): Customer {
  const customer = useContext(CustomerContext);
  if (!customer) throw new Error('Outside CustomerProvider');
  return customer;
}
