'use client';

import Link from '../ui/link';
import { useEffect, useState } from 'react';
import { type Order, shortNumber, unitsOf } from '../orders/order';
import { OrderList } from '../orders/order-list';
import { statusView } from '../orders/order-status';
import { documentVisibility } from '../state/poller';
import { formatMoney } from '../shop/money';
import { useStoreLookup } from '../shop/use-catalog';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button, ButtonLink, TextButton } from '../ui/button';
import { formatDay } from '../ui/dates';
import { EmptyState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { StatusChip } from '../ui/status-chip';
import { StoreLogo, StoreName } from '../ui/store-brand';
import { TopBar } from '../ui/top-bar';
import { useCustomer } from './customer';
import styles from './orders-screen.module.css';
import page from './page.module.css';
import { orderPath, STORES_PATH } from './paths';
import { RepeatButton } from './repeat-button';

const plural = (count: number) => `${count} ${count === 1 ? 'producto' : 'productos'}`;

/** CUS-14. */
export function OrdersScreen() {
  const { orders: api, catalog } = useCustomer();
  const storeOf = useStoreLookup(catalog);
  const [list] = useState(() => new OrderList((cursor) => api.list({ cursor })));
  const { status, orders, nextCursor, busy, stale } = useObservable(list);

  useEffect(() => {
    void list.refresh();
    return documentVisibility.subscribe(() => {
      if (!documentVisibility.isHidden()) void list.refresh();
    });
  }, [list]);

  const isOver = (order: Order) => statusView(order.status).phase === 'final';
  const active = orders.filter((order) => !isOver(order));
  const past = orders.filter(isOver);

  return (
    <main className={page.screen}>
      <TopBar title="Pedidos">
        {status === 'ready' && <TextButton onClick={() => void list.refresh()}>Actualizar</TextButton>}
      </TopBar>
      <div className={page.body} aria-busy={busy !== undefined}>
        {status === 'loading' && <Skeleton rows={4} label="Cargando tus pedidos" />}
        {status === 'failed' && (
          <EmptyState icon="no-signal" title="No pudimos cargar tus pedidos" text="Revisa tu conexión y vuelve a intentar.">
            <Button onClick={() => void list.refresh()}>Reintentar</Button>
          </EmptyState>
        )}
        {status === 'ready' && stale && (
          <Banner tone="warning" role="status">
            No pudimos actualizar la lista. Mostramos lo último que sabemos.
          </Banner>
        )}
        {status === 'ready' && orders.length === 0 && (
          <EmptyState icon="bag" title="Aún no tienes pedidos">
            <ButtonLink href={STORES_PATH}>Explorar tiendas</ButtonLink>
          </EmptyState>
        )}
        {active.length > 0 && (
          <section className={styles.section} aria-labelledby="en-curso">
            <h2 id="en-curso" className={page.overline}>
              En curso
            </h2>
            <ul className={styles.list}>
              {active.map((order) => (
                <li key={order.id}>
                  <Link href={orderPath(order.id)} className={`${page.card} ${styles.active}`}>
                    <span className={styles.row}>
                      <StoreLogo of={storeOf(order.tenantId)} />
                      <span className={styles.text}>
                        <b>
                          <StoreName of={storeOf(order.tenantId)} />
                        </b>
                        <span className={page.muted}>
                          {shortNumber(order.id)} · {plural(unitsOf(order))}
                        </span>
                      </span>
                      <StatusChip status={order.status} />
                    </span>
                    <span className={styles.row}>
                      <b className={styles.text}>{statusView(order.status).note}</b>
                      <b>{formatMoney(order.total)}</b>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {past.length > 0 && (
          <section className={styles.section} aria-labelledby="anteriores">
            <h2 id="anteriores" className={page.overline}>
              Anteriores
            </h2>
            <ul className={styles.list}>
              {past.map((order) => (
                <li key={order.id} className={styles.past}>
                  <Link href={orderPath(order.id)} className={styles.link}>
                    <StoreLogo of={storeOf(order.tenantId)} />
                    <span className={styles.text}>
                      <b>
                        <StoreName of={storeOf(order.tenantId)} />
                      </b>
                      <span className={page.muted}>
                        {shortNumber(order.id)} · {order.dates.createdAt && `${formatDay(order.dates.createdAt)} · `}
                        {formatMoney(order.total)}
                      </span>
                      <StatusChip status={order.status} />
                    </span>
                  </Link>
                  <RepeatButton order={order} small />
                </li>
              ))}
            </ul>
          </section>
        )}
        {nextCursor !== undefined && (
          <Button size="md" tone="neutral" wide busy={busy === 'more'} onClick={() => void list.more()}>
            Ver más
          </Button>
        )}
      </div>
    </main>
  );
}
