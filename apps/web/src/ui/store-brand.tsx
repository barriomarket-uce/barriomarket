import { STORE } from '../shop/catalog';
import styles from './store-brand.module.css';

/** Class that gives the colour of the store to what is inside. */
export const storeBrand = styles.brand ?? '';

export function StoreLogo({ size = 'small' }: { size?: 'small' | 'medium' | 'large' }) {
  return (
    <span className={[styles.brand, styles.logo, styles[size]].filter(Boolean).join(' ')} aria-hidden="true">
      {STORE.initial}
    </span>
  );
}
