'use client';

import { useState } from 'react';
import { MAX_QUANTITY } from '../shop/cart';
import type { Product, Store } from '../shop/catalog';
import { formatMoney } from '../shop/money';
import { useNow } from '../state/use-now';
import { useObservable } from '../state/use-observable';
import { Button } from '../ui/button';
import { closedText } from '../ui/store-state';
import { Modal } from '../ui/modal';
import { ProductPhoto } from '../ui/product-photo';
import { Stepper } from '../ui/stepper';
import { useCustomer } from './customer';
import styles from './product-sheet.module.css';
import { unitsLeftText } from './units-left';

interface ProductSheetProps {
  store: Store;
  product: Product;
  /** When it is known and few. 0 is sold out */
  unitsLeft?: number;
  /** add: from the store. edit: from the cart */
  mode: 'add' | 'edit';
  onClose: () => void;
}

/** CUS-07. No options and no note: POST /orders does not accept them. */
export function ProductSheet({ store, product, unitsLeft, mode, onClose }: ProductSheetProps) {
  const { cart, addToCart, showToast } = useCustomer();
  useObservable(cart);
  const now = useNow();
  // The cart of another store would be emptied: what it has does not count
  const inCart = cart.accepts(store) ? cart.quantityOf(product.id) : 0;
  const limit = Math.min(unitsLeft ?? MAX_QUANTITY, MAX_QUANTITY);
  const max = mode === 'edit' ? limit : limit - inCart;
  const [chosen, setQuantity] = useState(mode === 'edit' ? inCart : 1);
  // What is left can change while the sheet is open
  const quantity = Math.max(1, Math.min(chosen, max));
  const isSoldOut = !product.available || unitsLeft === 0;
  // In the cart, its quantity can change although the store is closed: the cart itself says it
  const isClosed = mode === 'add' && !store.open;

  function save() {
    onClose();
    if (mode === 'add') return addToCart(store, product, quantity);
    cart.setQuantity(product.id, quantity);
    showToast({ text: 'Cantidad actualizada' });
  }

  return (
    <Modal variant="sheet" title={product.name} picture={<ProductPhoto url={product.photoUrl} large />} onClose={onClose}>
      <p className={styles.price}>{formatMoney(product.price)}</p>
      {product.description && <p className={styles.description}>{product.description}</p>}
      {unitsLeft !== undefined && !isSoldOut && <p className={styles.description}>{unitsLeftText(unitsLeft)}</p>}
      {isSoldOut ? (
        <p className={styles.reason}>La tienda no tiene este producto ahora.</p>
      ) : isClosed ? (
        <p className={styles.reason}>{closedText(store, now)}</p>
      ) : (
        max < 1 && (
          <p className={styles.reason}>
            {limit < MAX_QUANTITY ? `Ya tienes ${inCart} en tu carrito y no quedan más.` : `Ya tienes ${MAX_QUANTITY} en tu carrito, el máximo por producto.`}
          </p>
        )
      )}
      <div className={styles.foot}>
        {isSoldOut || isClosed ? (
          <Button wide disabled>
            {isSoldOut ? 'Agotado' : 'Tienda cerrada'}
          </Button>
        ) : (
          <>
            <Stepper name={product.name} value={quantity} max={max} onChange={setQuantity} />
            <Button wide disabled={max < 1} onClick={save}>
              {mode === 'edit' ? 'Actualizar' : 'Agregar'} · {formatMoney(product.price * quantity)}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}
