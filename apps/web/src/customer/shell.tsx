'use client';

import Link from '../ui/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useSession } from '../session/app-session';
import { Icon } from '../ui/icon';
import { Brand } from '../ui/logo';
import { CART_PATH, CHECKOUT_PATH, ORDERS_PATH, PAYMENT_PATH, STORE_PATH, STORES_PATH } from './paths';
import styles from './shell.module.css';

/** Only what exists. On a phone it is at the bottom, except where the main action of the screen is there. */
export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { session } = useSession();
  const inShop = [STORES_PATH, STORE_PATH, CART_PATH, CHECKOUT_PATH].includes(pathname);
  const inPurchase = [CART_PATH, CHECKOUT_PATH, PAYMENT_PATH].includes(pathname);
  return (
    <div className={inPurchase ? styles.shell : `${styles.shell} ${styles.withNavigation}`}>
      <header className={inPurchase ? `${styles.header} ${styles.purchase}` : styles.header}>
        <div className={styles.brand}>
          <Brand />
        </div>
        <nav className={styles.navigation} aria-label="Principal">
          <Link href={STORES_PATH} className={styles.item} aria-current={inShop ? 'page' : undefined}>
            <Icon name="store" size={24} />
            Tiendas
          </Link>
          <Link href={ORDERS_PATH} className={styles.item} aria-current={inShop ? undefined : 'page'}>
            <Icon name="bag" size={24} />
            Pedidos
          </Link>
          <button type="button" className={styles.item} onClick={() => void session.signOut()}>
            <Icon name="logout" size={24} />
            Cerrar sesión
          </button>
        </nav>
      </header>
      {children}
    </div>
  );
}
