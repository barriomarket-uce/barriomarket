import { Icon } from './icon';
import styles from './logo.module.css';

export function Logo({ large = false }: { large?: boolean }) {
  return (
    <span className={large ? `${styles.logo} ${styles.large}` : styles.logo}>
      <Icon name="home" size={large ? 53 : 24} />
    </span>
  );
}

/** Logo and name, at the top of a screen. */
export function Brand() {
  return (
    <div className={styles.brand}>
      <Logo />
      BarrioMarket
    </div>
  );
}
