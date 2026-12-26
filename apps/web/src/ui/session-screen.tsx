import { ROLE_NAMES } from '../session/access';
import type { SessionUser } from '../session/claims';
import { Button } from './button';
import { Brand } from './logo';
import styles from './session-screen.module.css';

/** First screen of a zone until its own one exists (BM-42 and BM-43). */
export function SessionScreen({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  return (
    <main className={styles.screen}>
      <Brand />
      <h1 className={styles.title}>Tu sesión</h1>
      <dl className={styles.card}>
        <div>
          <dt className={styles.name}>Usuario</dt>
          <dd className={styles.value}>{user.username}</dd>
        </div>
        <div>
          <dt className={styles.name}>Tipo de cuenta</dt>
          <dd className={`${styles.value} ${styles.role}`}>{user.roles.map((role) => ROLE_NAMES[role]).join(', ')}</dd>
        </div>
      </dl>
      <Button onClick={onSignOut}>Cerrar sesión</Button>
    </main>
  );
}
