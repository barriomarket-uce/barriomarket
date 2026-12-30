'use client';

import { createContext, type ReactNode, useContext, useState } from 'react';
import { OrdersApi } from '../orders/orders-api';
import { useApi, useSession } from '../session/app-session';
import { Cart } from '../shop/cart';
import { STORE } from '../shop/catalog';
import { Checkout } from '../shop/checkout';
import { StoresApi } from '../shop/stores-api';
import { Toast, type ToastMessage } from '../ui/toast';

interface Customer {
  orders: OrdersApi;
  cart: Cart;
  checkout: Checkout;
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
    const stores = new StoresApi(api);
    const cart = new Cart(window.sessionStorage, username);
    return { orders, cart, checkout: new Checkout(async (order) => orders.create(await stores.tenantOf(STORE.slug), order), cart) };
  });
  const [toast, setToast] = useState<ToastMessage>();
  const [cartNotice, setCartNotice] = useState<string>();
  return (
    <CustomerContext value={{ ...services, showToast: setToast, cartNotice, setCartNotice }}>
      {children}
      <Toast message={toast} onDone={() => setToast(undefined)} />
    </CustomerContext>
  );
}

export function useCustomer(): Customer {
  const customer = useContext(CustomerContext);
  if (!customer) throw new Error('Outside CustomerProvider');
  return customer;
}
