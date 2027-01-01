'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { ROLE_NAMES } from '../session/access';
import { useSession } from '../session/app-session';
import { useStoreLookup } from '../shop/use-catalog';
import { Icon } from '../ui/icon';
import Link from '../ui/link';
import { storeBrand, StoreLogo, StoreName } from '../ui/store-brand';
import { useMerchant } from './merchant';
import { BOARD_PATH, HISTORY_PATH, PRODUCTS_PATH } from './paths';
import styles from './shell.module.css';

/** Only what exists: a side bar on a computer; on a phone, the store at the top and the routes at the bottom. */
export function MerchantShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { session } = useSession();
  const { user, waiting, catalog } = useMerchant();
  // Its name does not change during the day: once is enough
  const store = useStoreLookup(catalog, Infinity)(user.tenantId);
  const here = [PRODUCTS_PATH, HISTORY_PATH].find((path) => pathname.startsWith(path)) ?? BOARD_PATH;
  const currentIf = (path: string) => (path === here ? 'page' : undefined);
  return (
    <div className={`${storeBrand} ${styles.shell}`}>
      <header className={styles.side}>
        <div className={styles.store}>
          <StoreLogo of={store} />
          <span className={styles.names}>
            <b>
              <StoreName of={store} fallback="Tu tienda" />
            </b>
            <span className={styles.small}>con BarrioMarket</span>
          </span>
        </div>
        <p className={styles.user}>
          <b>{user.username}</b>
          <span className={styles.small}>{user.roles.map((role) => ROLE_NAMES[role]).join(', ')}</span>
        </p>
        <nav className={styles.navigation} aria-label="Principal">
          <Link href={BOARD_PATH} className={styles.item} aria-current={currentIf(BOARD_PATH)}>
            <Icon name="list" size={20} />
            Pedidos
            {waiting.length > 0 && (
              <span className={styles.count}>
                {waiting.length}
                <span className="visually-hidden"> por aceptar</span>
              </span>
            )}
          </Link>
          <Link href={PRODUCTS_PATH} className={styles.item} aria-current={currentIf(PRODUCTS_PATH)}>
            <Icon name="store" size={20} />
            Productos
          </Link>
          <Link href={HISTORY_PATH} className={styles.item} aria-current={currentIf(HISTORY_PATH)}>
            <Icon name="clock" size={20} />
            Historial
          </Link>
          <button type="button" className={`${styles.item} ${styles.out}`} onClick={() => void session.signOut()}>
            <Icon name="logout" size={20} />
            Cerrar sesión
          </button>
        </nav>
      </header>
      {children}
    </div>
  );
}
