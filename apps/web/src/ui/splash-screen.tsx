'use client';

import { useEffect, useState } from 'react';
import { Logo } from './logo';
import styles from './splash-screen.module.css';

const SLOW_AFTER_MS = 4_000;

/** SHR-01: the brand while the session is checked. */
export function SplashScreen() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <main className={styles.screen} aria-busy="true">
      <Logo large />
      <h1 className={styles.name}>BarrioMarket</h1>
      <p className={styles.text}>Del barrio, a tu puerta</p>
      <div className={styles.bar} aria-hidden="true" />
      <p className={styles.slow} role="status">
        {slow && 'Conectando con tu barrio…'}
      </p>
    </main>
  );
}
