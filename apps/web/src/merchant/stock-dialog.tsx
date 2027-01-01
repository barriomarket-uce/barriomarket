'use client';

import { type FormEvent, useId, useState } from 'react';
import type { Product } from '../shop/catalog';
import { useObservable } from '../state/use-observable';
import { Banner } from '../ui/banner';
import { Button } from '../ui/button';
import dialog from '../ui/dialog.module.css';
import { Modal } from '../ui/modal';
import { TextField } from '../ui/text-field';
import { useMerchant } from './merchant';
import { changeText, STILL_SOLD_OUT } from './stock-texts';
import { isBusy } from './store-stock';

/** Limit of inventory-service */
const MAX_UNITS = 9_999;

interface StockDialogProps {
  product: Product;
  onSaved: (product: Product, available: number) => void;
  onClose: () => void;
}

/** MER-11, for the owner. What it sends has the units that the owner saw, so it never overwrites the change of another one. */
export function StockDialog({ product: { id, name }, product, onSaved, onClose }: StockDialogProps) {
  const { stock } = useMerchant();
  const { levels, changes } = useObservable(stock);
  const level = levels.get(id);
  const change = changes.get(id);
  // The stock is read again meanwhile, but the owner writes with what was there when it opened
  const [seen] = useState(level?.available);
  const [text, setText] = useState(seen === undefined ? '' : String(seen));
  const helpId = useId();

  const isWaiting = isBusy(change);
  const failure = changeText(change);
  const available = /^\d{1,5}$/.test(text.trim()) ? Number(text) : undefined;
  const isValid = available !== undefined && available <= MAX_UNITS;
  // After a failure the owner has read how many there are now
  const expected = (change?.step === 'failed' ? change.now : undefined) ?? seen ?? 0;

  function close() {
    stock.dismiss(id);
    onClose();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!isValid || isWaiting) return;
    if (await stock.setAvailable(id, available, expected)) onSaved(product, available);
  }

  return (
    <Modal variant="dialog" title={`${level ? 'Ajustar' : 'Registrar'} stock de ${name}`} onClose={close}>
      <form onSubmit={(event) => void save(event)} className={dialog.form} noValidate>
        <TextField
          label="Unidades disponibles para vender"
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          value={text}
          disabled={isWaiting}
          aria-describedby={helpId}
          aria-invalid={text !== '' && !isValid}
          onValue={setText}
        />
        <p id={helpId} className={dialog.text}>
          Quedarán exactamente estas unidades a la venta, de 0 a {MAX_UNITS}.
          {level !== undefined &&
            level.reserved > 0 &&
            (level.reserved === 1 ? ' La que está apartada en un pedido no se toca.' : ` Las ${level.reserved} apartadas en pedidos no se tocan.`)}
        </p>
        {level?.soldOut && <Banner tone="warning">{STILL_SOLD_OUT}</Banner>}
        {failure && (
          <Banner tone={change?.step === 'checking' ? 'info' : 'error'} role={change?.step === 'checking' ? 'status' : 'alert'}>
            {failure}
          </Banner>
        )}
        <div className={dialog.actions}>
          <Button size="md" tone="neutral" wide onClick={close}>
            Volver
          </Button>
          {change?.step === 'unchecked' ? (
            <Button size="md" wide onClick={() => void stock.review(id)}>
              Revisar
            </Button>
          ) : (
            <Button size="md" type="submit" wide busy={isWaiting} disabled={!isValid}>
              Guardar
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
