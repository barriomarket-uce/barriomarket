'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { shortNumber, unitsOf } from '../orders/order';
import { OrderList } from '../orders/order-list';
import { storeNote } from '../orders/order-status';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button, TextButton } from '../ui/button';
import { formatDay, formatTime } from '../ui/dates';
import { EmptyState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { StatusChip } from '../ui/status-chip';
import { filterOf, type HistoryFilter, RANGES, startOf, STATUS_FILTERS } from './history-filters';
import styles from './history-screen.module.css';
import { useMerchant } from './merchant';
import { Notices } from './notices';
import page from './page.module.css';
import { withQuery } from './paths';

/** Changes the address without asking anything to the server: a reload keeps the filters. */
const filterBy = (changes: Record<string, string | undefined>) => window.history.replaceState(null, '', withQuery(changes));

/** MER-07: every order, whatever its status. */
export function HistoryScreen() {
  const filter = filterOf(useSearchParams());
  const tag = (label: string, isPressed: boolean, changes: Record<string, string | undefined>) => (
    <button key={label} type="button" className={styles.tag} aria-pressed={isPressed} onClick={() => filterBy(changes)}>
      {label}
    </button>
  );
  return (
    <main className={page.screen}>
      <h1 className={page.title}>Historial</h1>
      <Notices />
      <div className={styles.filters}>
        <div className={styles.tags} role="group" aria-label="Fechas">
          {RANGES.map(({ id, label }) => tag(label, id === filter.range.id, { rango: id }))}
        </div>
        <div className={styles.tags} role="group" aria-label="Estado">
          {tag('Todos', filter.status === undefined, { estado: undefined })}
          {STATUS_FILTERS.map(({ status, label }) => tag(label, status === filter.status, { estado: status }))}
        </div>
      </div>
      <Results key={`${filter.range.id} ${filter.status}`} filter={filter} />
    </main>
  );
}

function Results({ filter: { range, status } }: { filter: HistoryFilter }) {
  const { api, seen, openOrder } = useMerchant();
  const [list] = useState(() => {
    let from = startOf(range, new Date());
    return new OrderList((cursor) => {
      // Every page of a list starts at the same moment, also if midnight comes in between
      if (cursor === undefined) from = startOf(range, new Date());
      return api.list({ status, from, cursor });
    });
  });
  const { status: state, orders, nextCursor, busy, stale } = useObservable(list);

  useEffect(() => {
    void list.reload();
    return seen.subscribe(() => {
      const order = seen.getState();
      if (order) list.apply(order);
    });
  }, [list, seen]);

  if (state === 'loading') return <Skeleton rows={5} label="Cargando el historial" />;
  if (state === 'failed') {
    return (
      <EmptyState icon="no-signal" title="No pudimos cargar el historial" text="Revisa tu conexión y vuelve a intentar.">
        <Button onClick={() => void list.reload()}>Reintentar</Button>
      </EmptyState>
    );
  }
  return (
    <div className={styles.results} aria-busy={busy !== undefined}>
      {stale && (
        <Banner tone="warning" role="status">
          No pudimos leer los pedidos. Mostramos lo último que sabemos.
        </Banner>
      )}
      {orders.length === 0 ? (
        <EmptyState icon="search" title="No hay pedidos con estos filtros" text="Prueba con más días o con otro estado." />
      ) : (
        // The roles are the ones of a table: on a phone the CSS turns the rows into cards, and it would lose them
        <table className={styles.table} role="table">
          <caption className="visually-hidden">Pedidos, del más reciente al más antiguo</caption>
          <thead role="rowgroup">
            <tr role="row">
              {['Pedido', 'Fecha', 'Productos', 'Total', 'Estado'].map((name) => (
                <th key={name} role="columnheader" scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {orders.map((order) => {
              const { createdAt } = order.dates;
              const units = unitsOf(order);
              const note = storeNote(order);
              return (
                <tr key={order.id} role="row" className={styles.row} data-order={order.id}>
                  <td role="cell" className={styles.number}>
                    <button
                      type="button"
                      className={styles.open}
                      aria-label={`Ver pedido ${shortNumber(order.id)}`}
                      onClick={() => openOrder(order.id)}
                    >
                      {shortNumber(order.id)}
                    </button>
                  </td>
                  <td role="cell" className={styles.date}>
                    {createdAt && `${formatDay(createdAt)} · ${formatTime(createdAt)}`}
                  </td>
                  <td role="cell" className={styles.units}>
                    {units}
                    <span className={styles.onPhone}> {units === 1 ? 'producto' : 'productos'}</span>
                  </td>
                  <td role="cell" className={styles.total}>
                    {formatMoney(order.total)}
                  </td>
                  <td role="cell" className={styles.status}>
                    <StatusChip status={order.status} />
                    {note && <span className={page.muted}>{note}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className={styles.foot}>
        <span className={page.muted}>
          {orders.length} {orders.length === 1 ? 'pedido' : 'pedidos'}
          {nextCursor !== undefined && ', y hay más'}
        </span>
        <TextButton onClick={() => void list.reload()}>Actualizar</TextButton>
        {nextCursor !== undefined && (
          <Button size="sm" tone="neutral" busy={busy === 'more'} onClick={() => void list.more()}>
            Ver más
          </Button>
        )}
      </div>
    </div>
  );
}
