'use client';

import { type ReactNode, useState } from 'react';
import type { Order } from '../orders/order';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import { formatTime } from '../ui/dates';
import { EmptyState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import styles from './board-screen.module.css';
import { useMerchant } from './merchant';
import { Notices } from './notices';
import { type Column, columnsOf, MAX_PER_STATUS } from './order-board';
import { NewOrderCard, OrderRow } from './order-card';
import page from './page.module.css';
import { SoundSwitch } from './sound-switch';
import { useNow } from './use-now';

const TITLES: Record<Column, string> = { new: 'Nuevos', preparing: 'Preparando', ready: 'Listos para retiro' };
const COLUMNS = Object.keys(TITLES) as Column[];

/** MER-02: what the store has to attend, in three columns; on a phone, one at a time. */
export function BoardScreen() {
  const { board, alert } = useMerchant();
  const { status, orders, incomplete, readAt, stale } = useObservable(board);
  const arrived = useObservable(alert);
  const [shown, setShown] = useState<Column>('new');
  const now = useNow();
  const { toAccept, unpaid, preparing, ready } = columnsOf(orders);

  const counts: Record<Column, { text: string; label: string }> = {
    new: { text: `${toAccept.length} + ${unpaid.length}`, label: `${toAccept.length} por aceptar y ${unpaid.length} esperando el pago` },
    preparing: { text: String(preparing.length), label: String(preparing.length) },
    ready: { text: String(ready.length), label: String(ready.length) },
  };
  const rows = (list: Order[]) => list.map((order) => <OrderRow key={order.id} order={order} now={now} />);
  const contents: Record<Column, ReactNode> = {
    new: (
      <>
        <Group title="Por aceptar" empty="No hay pedidos por aceptar.">
          {toAccept.map((order) => (
            <NewOrderCard key={order.id} order={order} now={now} isNew={arrived.includes(order.id)} />
          ))}
        </Group>
        <Group title="Esperando el pago" empty="Ninguno espera el pago.">
          {rows(unpaid)}
        </Group>
      </>
    ),
    preparing: <Group empty="No hay pedidos en preparación.">{rows(preparing)}</Group>,
    ready: <Group empty="No hay pedidos listos.">{rows(ready)}</Group>,
  };
  const count = (column: Column) => (
    <span className={`${styles.count} ${styles[column]}`}>
      <span aria-hidden="true">{counts[column].text}</span>
      <span className="visually-hidden">{counts[column].label}</span>
    </span>
  );

  return (
    <main className={page.screen}>
      <div className={page.head}>
        <h1 className={page.title}>Pedidos</h1>
        <SoundSwitch />
      </div>
      <Notices />
      {status === 'loading' && <Skeleton rows={4} label="Cargando los pedidos" />}
      {status === 'failed' && (
        <EmptyState icon="no-signal" title="No pudimos cargar los pedidos" text="Lo intentaremos de nuevo en unos segundos.">
          <Button onClick={() => void board.refresh()}>Reintentar</Button>
        </EmptyState>
      )}
      {status === 'ready' && (
        <>
          {stale && (
            <Banner tone="warning" role="status">
              No pudimos actualizar los pedidos. Mostramos los de las {readAt && formatTime(readAt)} y seguimos intentando.
            </Banner>
          )}
          {incomplete.length > 0 && (
            <Banner tone="warning" role="status">
              Hay más pedidos de los que caben en {incomplete.map((column) => `«${TITLES[column]}»`).join(' y ')}: mostramos los{' '}
              {MAX_PER_STATUS} más recientes de cada estado y faltan los más antiguos. Búscalos en el historial.
            </Banner>
          )}
          <div className={styles.tabs} role="group" aria-label="Columna que se muestra">
            {COLUMNS.map((column) => (
              <button key={column} type="button" className={styles.tab} aria-pressed={column === shown} onClick={() => setShown(column)}>
                {column === 'ready' ? 'Listos' : TITLES[column]}
                {count(column)}
              </button>
            ))}
          </div>
          <div className={styles.columns}>
            {COLUMNS.map((column) => (
              <section
                key={column}
                className={column === shown ? styles.column : `${styles.column} ${styles.other}`}
                aria-labelledby={`column-${column}`}
              >
                <div className={styles.head}>
                  <h2 id={`column-${column}`} className={page.overline}>
                    {TITLES[column]}
                  </h2>
                  {count(column)}
                </div>
                {contents[column]}
              </section>
            ))}
          </div>
        </>
      )}
    </main>
  );
}

function Group({ title, empty, children }: { title?: string; empty: string; children: ReactNode[] }) {
  return (
    <div className={styles.group}>
      {title && <h3 className={styles.subtitle}>{title}</h3>}
      {children.length > 0 ? <ul className={styles.list}>{children}</ul> : <p className={page.muted}>{empty}</p>}
    </div>
  );
}
