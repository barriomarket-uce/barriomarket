import type { ReactNode } from 'react';
import { type StatusTone, statusView } from '../orders/order-status';
import styles from './status-chip.module.css';

export function Chip({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return <span className={`${styles.chip} ${styles[tone]}`}>{children}</span>;
}

export function StatusChip({ status }: { status: string }) {
  const { label, tone } = statusView(status);
  return <Chip tone={tone}>{label}</Chip>;
}
