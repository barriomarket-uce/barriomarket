'use client';

import type { ReactNode } from 'react';
import { type Order, shortNumber, unitsOf } from '../orders/order';
import { enteredAt, isWithoutCourier, type StoreAction, storeNote } from '../orders/order-status';
import { formatMoney } from '../shop/money';
import { Button } from '../ui/button';
import { formatAge } from '../ui/dates';
import { useMerchant } from './merchant';
import styles from './order-card.module.css';
import { useStoreOrder } from './use-store-order';

const MAX_LINES = 4;

interface CardProps {
  order: Order;
  now: Date;
}

const ageOf = (order: Order, now: Date) => {
  const since = enteredAt(order);
  return since && formatAge(since, now);
};
const productsText = (count: number) => `${count} ${count === 1 ? 'producto' : 'productos'}`;

/** The whole card opens the order; its buttons are above that. */
function OpenButton({ order, children }: { order: Order; children: ReactNode }) {
  const { openOrder } = useMerchant();
  return (
    <button type="button" className={styles.open} aria-label={`Ver pedido ${shortNumber(order.id)}`} onClick={() => openOrder(order.id)}>
      {children}
    </button>
  );
}

/** PAID: the store has to answer, so it has everything that is needed to decide. */
export function NewOrderCard({ order, now, isNew }: CardProps & { isNew: boolean }) {
  const { act, actions } = useMerchant();
  const { working, mustReview, can, isDisabled } = useStoreOrder(order);
  const rest = order.lines.length - MAX_LINES;
  return (
    <li className={`${styles.card} ${styles.highlight}`} data-order={order.id}>
      <p className={styles.overline}>
        {isNew ? 'Pedido nuevo · ' : ''}
        {ageOf(order, now)}
      </p>
      <OpenButton order={order}>
        <span className={styles.number}>{shortNumber(order.id)}</span>
      </OpenButton>
      <div className={styles.content}>
        <ul>
          {order.lines.slice(0, MAX_LINES).map(({ productId, name, quantity, unitPrice }, index) => (
            <li key={`${productId}-${index}`} className={styles.line}>
              <span>
                {quantity} × {name}
              </span>
              <span>{formatMoney(unitPrice * quantity)}</span>
            </li>
          ))}
          {rest > 0 && <li>y {rest} más</li>}
        </ul>
        <p className={`${styles.line} ${styles.total}`}>
          <span>Total con envío</span>
          <span>{formatMoney(order.total)}</span>
        </p>
      </div>
      <div className={styles.actions}>
        {mustReview ? (
          <Button size="md" tone="on-brand" wide onClick={() => void actions.review(order.id)}>
            Revisar
          </Button>
        ) : (
          <>
            {can('accept') && (
              <Button size="md" tone="on-brand" wide busy={working === 'accept'} disabled={isDisabled('accept')} onClick={() => act('accept', order)}>
                {working === 'accept' ? 'En proceso…' : 'Aceptar'}
              </Button>
            )}
            {can('reject') && (
              <Button size="md" tone="on-brand-outline" busy={working === 'reject'} disabled={isDisabled('reject')} onClick={() => act('reject', order)}>
                Rechazar
              </Button>
            )}
          </>
        )}
      </div>
    </li>
  );
}

const MAIN_ACTIONS: { action: StoreAction; label: string }[] = [
  { action: 'pay', label: 'Confirmar pago (demostración)' },
  { action: 'ready', label: 'Listo' },
];

/** Every other order: one line, with the next step if this user has one. */
export function OrderRow({ order, now }: CardProps) {
  const { act, actions } = useMerchant();
  const { working, mustReview, can, isDisabled } = useStoreOrder(order);
  const next = MAIN_ACTIONS.find(({ action }) => can(action));
  // The column already says it for the rest
  const note = order.status === 'READY_FOR_PICKUP' || order.status === 'ASSIGNED' ? storeNote(order) : undefined;
  return (
    <li className={`${styles.card} ${styles.row}`} data-order={order.id}>
      <OpenButton order={order}>
        <b>{shortNumber(order.id)}</b>
      </OpenButton>
      <span className={styles.about}>
        {productsText(unitsOf(order))} · {ageOf(order, now)}
        {note && <span className={isWithoutCourier(order) ? styles.warning : styles.note}>{note}</span>}
      </span>
      {mustReview ? (
        <Button size="sm" tone="neutral" onClick={() => void actions.review(order.id)}>
          Revisar
        </Button>
      ) : (
        next && (
          <Button size="sm" busy={working === next.action} disabled={isDisabled(next.action)} onClick={() => act(next.action, order)}>
            {working === next.action ? 'En proceso…' : next.label}
          </Button>
        )
      )}
      {working && working !== next?.action && <span className={styles.note}>En proceso…</span>}
    </li>
  );
}
