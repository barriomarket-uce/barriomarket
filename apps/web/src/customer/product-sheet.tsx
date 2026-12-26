'use client';

import { useState } from 'react';
import { MAX_QUANTITY } from '../shop/cart';
import type { Product } from '../shop/catalog';
import { formatMoney } from '../shop/money';
import { useObservable } from '../state/use-observable';
import { Button } from '../ui/button';
import { Modal } from '../ui/modal';
import { ProductArt } from '../ui/product-art';
import { Stepper } from '../ui/stepper';
import { useCustomer } from './customer';
import styles from './product-sheet.module.css';

interface ProductSheetProps {
  product: Product;
  /** add: from the store. edit: from the cart */
  mode: 'add' | 'edit';
  onClose: () => void;
}

/** CUS-07. No options and no note: POST /orders does not accept them. */
export function ProductSheet({ product, mode, onClose }: ProductSheetProps) {
  const { cart, showToast } = useCustomer();
  useObservable(cart);
  const inCart = cart.quantityOf(product.id);
  const max = mode === 'edit' ? MAX_QUANTITY : MAX_QUANTITY - inCart;
  const [quantity, setQuantity] = useState(mode === 'edit' ? inCart : 1);

  function save() {
    if (mode === 'edit') cart.setQuantity(product.id, quantity);
    else cart.add(product.id, quantity);
    showToast({ text: mode === 'edit' ? 'Cantidad actualizada' : `Agregado: ${product.name}` });
    onClose();
  }

  return (
    <Modal variant="sheet" title={product.name} picture={<ProductArt drawing={product.drawing} large />} onClose={onClose}>
      <p className={styles.price}>{formatMoney(product.price)}</p>
      <p className={styles.description}>{product.description}</p>
      {max < 1 && <p className={styles.description}>Ya tienes {MAX_QUANTITY} en tu carrito, el máximo por producto.</p>}
      <div className={styles.foot}>
        <Stepper name={product.name} value={quantity} max={max} onChange={setQuantity} />
        <Button wide disabled={max < 1} onClick={save}>
          {mode === 'edit' ? 'Actualizar' : 'Agregar'} · {formatMoney(product.price * quantity)}
        </Button>
      </div>
    </Modal>
  );
}
