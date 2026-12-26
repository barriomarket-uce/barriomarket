import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './icon';
import styles from './top-bar.module.css';

interface TopBarProps {
  title: string;
  /** Route of the "Volver" button; without it there is none */
  back?: string;
  /** False when the screen has another main heading */
  heading?: boolean;
  children?: ReactNode;
}

export function TopBar({ title, back, heading = true, children }: TopBarProps) {
  const Title = heading ? 'h1' : 'p';
  return (
    <div className={styles.bar}>
      {back && (
        <Link href={back} className={styles.back} aria-label="Volver">
          <Icon name="back" size={22} />
        </Link>
      )}
      <Title className={back ? styles.title : `${styles.title} ${styles.large}`}>{title}</Title>
      {children}
    </div>
  );
}
