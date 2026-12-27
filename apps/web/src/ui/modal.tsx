'use client';

import { type ReactNode, useEffectEvent, useId, useLayoutEffect, useRef } from 'react';
import { Icon } from './icon';
import styles from './modal.module.css';

interface ModalProps {
  /** sheet: from the bottom on a phone, and a panel on the right on a computer */
  variant: 'sheet' | 'dialog';
  title: string;
  /** Something above the title, up to the edges */
  picture?: ReactNode;
  /** Next to the title */
  badge?: ReactNode;
  /** Always visible, at the bottom */
  footer?: ReactNode;
  children: ReactNode;
  onClose: () => void;
}

/**
 * It is open while it is mounted. The browser keeps the focus inside, closes it with Escape and gives the
 * focus back to where it was.
 */
export function Modal({ variant, title, picture, badge, footer, children, onClose }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const close = useEffectEvent(onClose);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    // The event comes later: in development, React has already opened it again
    const closed = () => !element.open && close();
    element.showModal();
    element.addEventListener('close', closed);
    return () => {
      element.removeEventListener('close', closed);
      element.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={`${styles.modal} ${styles[variant]}`}
      aria-labelledby={titleId}
      // The backdrop belongs to the dialog; its content is always inside the inner box
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className={styles.box}>
        {picture}
        <div className={styles.content}>
          {badge ? (
            <div className={styles.head}>
              <h2 id={titleId} className={styles.title}>
                {title}
              </h2>
              {badge}
            </div>
          ) : (
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
          )}
          {children}
        </div>
        {variant === 'sheet' && (
          <button type="button" className={styles.close} aria-label="Cerrar" onClick={onClose}>
            <Icon name="close" size={22} />
          </button>
        )}
        {footer && <div className={styles.footer}>{footer}</div>}
      </div>
    </dialog>
  );
}
