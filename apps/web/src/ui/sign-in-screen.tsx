'use client';

import { type FormEvent, useState } from 'react';
import { signInMessage } from '../session/sign-in-message';
import { Button } from './button';
import { Brand } from './logo';
import { Neighbourhood } from './neighbourhood';
import styles from './sign-in-screen.module.css';
import { TextField } from './text-field';

interface SignInScreenProps {
  /** The previous session ended by itself */
  expired: boolean;
  onSignIn: (username: string, password: string) => Promise<unknown>;
}

/** SHR-02. Registration and password recovery are not here because they do not exist yet. */
export function SignInScreen({ expired, onSignIn }: SignInScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const user = username.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !user || !password) return;
    setBusy(true);
    setError(undefined);
    try {
      await onSignIn(user, password);
    } catch (failure) {
      setError(signInMessage(failure));
      setBusy(false);
    }
  }

  return (
    <main className={styles.screen}>
      <div className={styles.picture}>
        <Neighbourhood />
      </div>
      <div className={styles.panel}>
        <Brand />
        <div className={styles.heading}>
          <h1 className={styles.title}>Hola de nuevo</h1>
          <p className={styles.subtitle}>Ingresa con tu cuenta de cliente o de comercio.</p>
        </div>
        {expired && !error && (
          <p className={`${styles.banner} ${styles.notice}`} role="status">
            Tu sesión terminó. Vuelve a ingresar.
          </p>
        )}
        {/* method post: if the form were sent before the scripts load, nothing would end in the address */}
        <form className={styles.form} method="post" onSubmit={submit}>
          <TextField
            label="Usuario o correo"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            disabled={busy}
            value={username}
            onValue={setUsername}
          />
          <TextField
            label="Contraseña"
            name="password"
            autoComplete="current-password"
            password
            required
            disabled={busy}
            value={password}
            onValue={setPassword}
          />
          {error && (
            <p className={`${styles.banner} ${styles.error}`} role="alert">
              {error}
            </p>
          )}
          <Button type="submit" wide busy={busy} disabled={!user || !password}>
            Iniciar sesión
          </Button>
        </form>
      </div>
    </main>
  );
}
