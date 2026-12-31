'use client';

import { useEffect, useEffectEvent, useState } from 'react';
import { type Order, shortNumber } from '../orders/order';
import { isWithoutCourier, type StoreAction, storeNote } from '../orders/order-status';
import { OrderWatcher } from '../orders/order-watcher';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import { formatDay, formatTime } from '../ui/dates';
import { Modal } from '../ui/modal';
import { OrderAmounts } from '../ui/order-amounts';
import { OrderTimeline } from '../ui/order-timeline';
import { Skeleton } from '../ui/skeleton';
import { StatusChip } from '../ui/status-chip';
import { useMerchant } from './merchant';
import styles from './order-panel.module.css';
import page from './page.module.css';
import { useStoreOrder } from './use-store-order';

/** MER-03: an order in a panel, above the board or the history. It is read alone while it is open. */
export function OrderPanel({ id }: { id: string }) {
  const { read, seen, board, actions, closeOrder } = useMerchant();
  const [watcher] = useState(() => {
    const watcher = new OrderWatcher((signal) => read(id, signal));
    const known = board.find(id);
    if (known) watcher.apply(known);
    return watcher;
  });
  const watched = useObservable(watcher);

  useEffect(() => {
    watcher.start();
    // What an action reads
    const stopListening = seen.subscribe(() => {
      const order = seen.getState();
      if (order?.id === id) watcher.apply(order);
    });
    return () => {
      stopListening();
      watcher.stop();
    };
  }, [watcher, seen, id]);

  const close = () => {
    // The failure was in the panel, so it has been read. That the courier left stays: the button must not come back
    const state = actions.getState().get(id)?.state;
    if (state?.step === 'failed' && state.reason !== 'trip-started') actions.dismiss(id);
    closeOrder();
  };

  const order = watched.status === 'ready' ? watched.order : undefined;
  return (
    <Modal
      variant="sheet"
      title={`Pedido ${shortNumber(id)}`}
      badge={order && <StatusChip status={order.status} />}
      footer={order && <PanelActions order={order} />}
      onClose={close}
    >
      {watched.status === 'ready' && <PanelContent order={watched.order} stale={watched.stale} />}
      {watched.status === 'not-found' && <p>No encontramos este pedido. Revisa el enlace o búscalo en el historial.</p>}
      {(watched.status === 'loading' || watched.status === 'unavailable') && (
        <>
          {watched.status === 'unavailable' && (
            <Banner tone="warning" role="status">
              No pudimos cargar el pedido. Lo intentaremos de nuevo en unos segundos.
            </Banner>
          )}
          <Skeleton rows={3} label="Buscando el pedido" />
        </>
      )}
    </Modal>
  );
}

interface PanelButton {
  action: StoreAction;
  label: string;
  tone: 'primary' | 'neutral' | 'danger-outline';
  /** Works while the panel is open */
  key?: string;
}

const BUTTONS: PanelButton[] = [
  { action: 'cancel', label: 'Cancelar pedido', tone: 'danger-outline' },
  { action: 'reject', label: 'Rechazar', tone: 'neutral', key: 'R' },
  { action: 'accept', label: 'Aceptar', tone: 'primary', key: 'A' },
  { action: 'ready', label: 'Listo para retiro', tone: 'primary', key: 'L' },
];

const isWriting = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** What the user can do now, with its shortcuts. */
function PanelActions({ order }: { order: Order }) {
  const { act, actions, askingId } = useMerchant();
  const { working, mustReview, can, isDisabled } = useStoreOrder(order);
  const buttons = BUTTONS.filter(({ action }) => can(action));

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat || event.isComposing || isWriting(event.target)) return;
    if (askingId !== undefined) return;
    const button = buttons.find(({ key }) => key === event.key.toUpperCase());
    if (!button || isDisabled(button.action)) return;
    event.preventDefault();
    act(button.action, order);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, []);

  if (mustReview) {
    return (
      <Button size="md" tone="neutral" wide onClick={() => void actions.review(order.id)}>
        Revisar
      </Button>
    );
  }
  if (buttons.length === 0) return null;
  return (
    <div className={styles.actions}>
      {buttons.map(({ action, label, tone, key }) => (
        <Button
          key={action}
          size="md"
          tone={tone}
          busy={working === action}
          disabled={isDisabled(action)}
          aria-keyshortcuts={key}
          onClick={() => act(action, order)}
        >
          {label}
          {key && (
            <span className={styles.key} aria-hidden="true">
              · {key}
            </span>
          )}
        </Button>
      ))}
    </div>
  );
}

function PanelContent({ order, stale }: { order: Order; stale: boolean }) {
  const { askingId, roles } = useMerchant();
  const { working, failure } = useStoreOrder(order);
  const { createdAt } = order.dates;
  const note = storeNote(order);
  return (
    <>
      {stale && (
        <Banner tone="warning" role="status">
          No pudimos actualizar el pedido. Mostramos lo último que sabemos.
        </Banner>
      )}
      {failure && askingId !== order.id && (
        <Banner tone="error" role="alert">
          {failure}
        </Banner>
      )}
      <div role="status" className={styles.state}>
        {working ? (
          <b>En proceso…</b>
        ) : (
          note && !isWithoutCourier(order) && <b>{note}</b>
        )}
        {createdAt && (
          <span className={page.muted}>
            Pedido el {formatDay(createdAt)} a las {formatTime(createdAt)}
          </span>
        )}
      </div>
      {order.status === 'CREATED' && (
        <p className={page.muted}>Todavía no hay que prepararlo: podrás aceptarlo cuando el cliente pague. Si no paga en 15 minutos, se cancela solo.</p>
      )}
      {isWithoutCourier(order) && (
        <Banner tone="error">
          {note}. La búsqueda terminó y no se repite.{' '}
          {roles.includes('TENANT_OWNER') ? 'Puedes cancelar el pedido.' : 'El dueño del comercio puede cancelar el pedido.'}
        </Banner>
      )}
      {order.status === 'REJECTED' && <Banner tone="error">Pedido rechazado{order.rejectionReason ? `: ${order.rejectionReason}` : '.'}</Banner>}
      {order.status === 'CANCELLED' && (
        <Banner tone="error">Pedido cancelado{order.cancellationReason ? `: ${order.cancellationReason}` : '.'}</Banner>
      )}
      <section className={styles.products} aria-label="Productos y total">
        <OrderAmounts order={order} />
      </section>
      <section className={styles.history} aria-labelledby="order-history">
        <h3 id="order-history" className={page.overline}>
          Qué pasó
        </h3>
        <OrderTimeline order={order} />
      </section>
    </>
  );
}
