import Link from './link';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './button.module.css';

const names = (...classes: (string | false | undefined)[]) => classes.filter(Boolean).join(' ');

type Tone = 'primary' | 'secondary' | 'neutral' | 'danger' | 'danger-outline' | 'on-brand' | 'on-brand-outline';

/** sm is the size inside rows; md, inside cards and dialogs; lg, the main action of a screen. */
interface Look {
  tone?: Tone;
  size?: 'sm' | 'md' | 'lg';
}

const look = ({ tone = 'primary', size = 'lg' }: Look) => names(styles.button, styles[tone], styles[size]);

interface ButtonProps extends Look, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  busy?: boolean;
  wide?: boolean;
}

export function Button({ tone, size, busy = false, wide = false, disabled, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={names(look({ tone, size }), wide && styles.wide, busy && styles.busy)}
    >
      {busy && <span className={styles.spinner} aria-hidden="true" />}
      {children}
    </button>
  );
}

/** A route that looks like a button. */
export function ButtonLink({ href, wide = false, children, ...rest }: Look & { href: string; wide?: boolean; children: ReactNode }) {
  return (
    <Link href={href} className={names(look(rest), wide && styles.wide)}>
      {children}
    </Link>
  );
}

/** An action that looks like a link. */
export function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={styles.link} onClick={onClick}>
      {children}
    </button>
  );
}
