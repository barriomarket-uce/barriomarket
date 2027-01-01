'use client';

import { useSearchParams } from 'next/navigation';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/api-client';
import { InventoryApi } from '../inventory/inventory-api';
import type { Order } from '../orders/order';
import type { StoreAction } from '../orders/order-status';
import { OrdersApi } from '../orders/orders-api';
import type { Role } from '../session/access';
import { useApi, useSession } from '../session/app-session';
import type { SessionUser } from '../session/claims';
import { CatalogApi } from '../shop/catalog-api';
import { Catalog } from '../shop/catalog-reader';
import { Observable } from '../state/observable';
import { useObservable } from '../state/use-observable';
import { storeBrand } from '../ui/store-brand';
import { Chime } from './chime';
import { NewOrderAlert, ordersToAttend } from './new-order-alert';
import { OrderBoard } from './order-board';
import { OrderPanel } from './order-panel';
import { openOrderOf, withQuery } from './paths';
import { ReasonDialog } from './reason-dialog';
import { StockMarks } from './stock-marks';
import { isWorking, StoreActions } from './store-actions';
import { StoreStock } from './store-stock';
import { useAlertInTitle } from './use-alert-in-title';

/** The last order that was read alone, for every list that shows it. */
class SeenOrder extends Observable<Order | undefined> {
  constructor() {
    super(undefined);
  }

  show(order: Order): void {
    this.change(order);
  }
}

const READ_TIMEOUT_MS = 10_000;

function createServices(client: ApiClient) {
  const api = new OrdersApi(client);
  const seen = new SeenOrder();
  const read = async (id: string, signal: AbortSignal) => {
    const order = await api.get(id, signal);
    seen.show(order);
    return order;
  };
  const send: Record<StoreAction, (id: string, reason: string) => Promise<void>> = {
    accept: (id) => api.accept(id),
    reject: (id, reason) => api.reject(id, reason),
    ready: (id) => api.markReady(id),
    cancel: (id, reason) => api.cancel(id, reason),
  };
  const chime = new Chime(window.localStorage);
  const stock = new StoreStock(new InventoryApi(client));
  return {
    api,
    catalog: new Catalog(new CatalogApi(client)),
    seen,
    read,
    chime,
    board: new OrderBoard((filter, signal) => api.list(filter, signal)),
    alert: new NewOrderAlert(chime.play),
    stock,
    marks: new StockMarks(stock),
    actions: new StoreActions(
      (action, id, reason) => send[action](id, reason),
      (id) => read(id, AbortSignal.timeout(READ_TIMEOUT_MS)).catch(() => undefined),
    ),
  };
}

interface Merchant extends ReturnType<typeof createServices> {
  user: SessionUser;
  roles: readonly Role[];
  openId?: string;
  openOrder: (id: string) => void;
  closeOrder: () => void;
  /** Does it, or asks for the reason first */
  act: (action: StoreAction, order: Order) => void;
  /** The order whose reason is being asked */
  askingId?: string;
  /** The orders that the alert is about, the oldest first */
  waiting: readonly Order[];
}

const MerchantContext = createContext<Merchant | undefined>(undefined);

const NOBODY: SessionUser = { username: '', roles: [] };
/** Marks the entry of the browser history that this app added, so that closing the panel goes back */
const PANEL_ENTRY = 'bmPanel';

/** What the screens of the store share. It is above them: the board is read and the alert rings in every one. */
export function MerchantProvider({ children }: { children: ReactNode }) {
  const client = useApi();
  const { state } = useSession();
  const user = state.status === 'signed-in' ? state.user : NOBODY;
  const [services] = useState(() => createServices(client));
  const { seen, board, alert, chime, actions } = services;
  const openId = openOrderOf(useSearchParams());
  const [asking, setAsking] = useState<{ action: 'reject' | 'cancel'; order: Order }>();
  const { orders } = useObservable(board);
  const records = useObservable(actions);
  // Worked out each time: an order comes back to the alert when it is still paid and nobody is on it any more
  const waiting = ordersToAttend(orders, (order) => {
    const record = records.get(order.id);
    return order.id === openId || order.id === asking?.order.id || (record !== undefined && isWorking(record, order));
  });
  useAlertInTitle(waiting.length);
  useEffect(() => alert.update(waiting.map(({ id }) => id)));

  useEffect(() => {
    const stopSound = chime.start();
    const stopListening = seen.subscribe(() => {
      const order = seen.getState();
      if (order) board.apply(order);
    });
    board.start();
    return () => {
      board.stop();
      stopListening();
      alert.stop();
      stopSound();
    };
  }, [seen, board, alert, chime]);

  // Going back takes a moment, and a second click on the button must not go back twice
  const isClosing = useRef(false);
  useEffect(() => {
    isClosing.current = false;
  }, [openId]);

  const act = (action: StoreAction, order: Order) => {
    if (action === 'reject' || action === 'cancel') setAsking({ action, order });
    else void actions.run(action, order);
  };
  // Without the router: nothing has to be asked to the server, and Next follows the history of the browser
  const openOrder = (id: string) => window.history.pushState({ [PANEL_ENTRY]: true }, '', withQuery({ id }));
  const closeOrder = () => {
    if (isClosing.current || openOrderOf(new URLSearchParams(window.location.search)) === undefined) return;
    isClosing.current = true;
    const { state: entry } = window.history as { state: Record<string, unknown> | null };
    if (entry?.[PANEL_ENTRY]) window.history.back();
    else window.history.replaceState(null, '', withQuery({ id: undefined }));
  };

  return (
    <MerchantContext value={{ ...services, user, roles: user.roles, openId, openOrder, closeOrder, act, askingId: asking?.order.id, waiting }}>
      {children}
      <div className={storeBrand}>
        {openId && <OrderPanel key={openId} id={openId} />}
        {asking && <ReasonDialog action={asking.action} asked={asking.order} onClose={() => setAsking(undefined)} />}
      </div>
    </MerchantContext>
  );
}

export function useMerchant(): Merchant {
  const merchant = useContext(MerchantContext);
  if (!merchant) throw new Error('Outside MerchantProvider');
  return merchant;
}
