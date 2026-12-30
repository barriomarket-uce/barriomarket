import type { StoreLookup } from '../shop/catalog-reader';
import { Icon } from './icon';
import styles from './store-brand.module.css';

/** Class that gives the colour of the stores to what is inside. The catalog has no colour and no logo of each one. */
export const storeBrand = styles.brand ?? '';

const ICON_SIZES = { small: 20, medium: 28, large: 48 } as const;

/** The initial of its name, or an icon if there is none. */
export function StoreLogo({ of: lookup, size = 'small' }: { of: StoreLookup; size?: keyof typeof ICON_SIZES }) {
  return (
    <span className={[styles.brand, styles.logo, styles[size]].filter(Boolean).join(' ')} aria-hidden="true">
      {lookup.status === 'known' && [...lookup.store.name][0]?.toUpperCase()}
      {lookup.status === 'unknown' && <Icon name="store" size={ICON_SIZES[size]} />}
    </span>
  );
}

/** The name, its space while it is being read, or a neutral text: never an identifier, and never another store. */
export function StoreName({ of: lookup, fallback = 'Tienda' }: { of: StoreLookup; fallback?: string }) {
  if (lookup.status === 'known') return lookup.store.name;
  if (lookup.status === 'unknown') return fallback;
  return (
    <span className={styles.loading}>
      <span className="visually-hidden">Cargando la tienda</span>
    </span>
  );
}
