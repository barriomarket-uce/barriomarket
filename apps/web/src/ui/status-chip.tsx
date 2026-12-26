import { statusView } from '../orders/order-status';
import styles from './status-chip.module.css';

export function StatusChip({ status }: { status: string }) {
  const { label, tone } = statusView(status);
  return <span className={`${styles.chip} ${styles[tone]}`}>{label}</span>;
}
