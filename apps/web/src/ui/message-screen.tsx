import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon';
import styles from './message-screen.module.css';

interface MessageScreenProps {
  icon: IconName;
  overline?: string;
  title: string;
  text: ReactNode;
  children?: ReactNode;
}

/** Full screen with a picture, a short text and what the user can do (SHR-07, SHR-08). */
export function MessageScreen({ icon, overline, title, text, children }: MessageScreenProps) {
  return (
    <main className={styles.screen}>
      <span className={styles.picture}>
        <Icon name={icon} size={59} stroke={1.6} />
      </span>
      {overline && <p className={styles.overline}>{overline}</p>}
      <h1 className={styles.title}>{title}</h1>
      <p className={styles.text}>{text}</p>
      {children}
    </main>
  );
}
