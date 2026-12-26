import type { ReactNode } from 'react';
import styles from './banner.module.css';

interface BannerProps {
  tone: 'info' | 'warning' | 'error';
  /** alert interrupts a screen reader; status waits; without it, it is plain text of the page */
  role?: 'alert' | 'status';
  children: ReactNode;
}

export function Banner({ tone, role, children }: BannerProps) {
  return (
    <div className={`${styles.banner} ${styles[tone]}`} role={role}>
      {children}
    </div>
  );
}
