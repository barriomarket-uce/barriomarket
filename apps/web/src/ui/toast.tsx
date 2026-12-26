'use client';

import { useEffect, useEffectEvent } from 'react';
import styles from './toast.module.css';

export interface ToastMessage {
  text: string;
  action?: { label: string; run: () => void };
}

const SHOWN_MS = 3_000;
/** Time to read it and reach the button */
const SHOWN_WITH_ACTION_MS = 6_000;

/** The region is always there, or a screen reader would not announce the first message. */
export function Toast({ message, onDone }: { message?: ToastMessage; onDone: () => void }) {
  const done = useEffectEvent(onDone);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => done(), message.action ? SHOWN_WITH_ACTION_MS : SHOWN_MS);
    return () => clearTimeout(timer);
  }, [message]);
  const action = message?.action;
  return (
    <div className={styles.region} role="status">
      {message && (
        <div className={styles.toast}>
          <span>{message.text}</span>
          {action && (
            <button
              type="button"
              className={styles.action}
              onClick={() => {
                action.run();
                onDone();
              }}
            >
              {action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
