import { useEffect, useEffectEvent, useState } from 'react';
import { monotonicNow } from '../state/monotonic';
import type { Order } from './order';

/** When the time is over, the service needs a moment to cancel the order. Later than this, only it knows why it did not. */
const GRACE_SECONDS = 30;
const READ_MS = 2_000;

export interface TimeToPay {
  /** Whole seconds left. Undefined when nobody said how long there is, and when it does not matter any more */
  seconds?: number;
  /** It reached zero: the order is read until the service says what happened with it */
  isOver: boolean;
}

/** The time left to pay an order. At zero it decides nothing: it reads the order again. */
export function useTimeToPay({ status, payBy }: Partial<Pick<Order, 'status' | 'payBy'>>, readAgain: () => Promise<unknown>): TimeToPay {
  const isWaiting = status === 'CREATED' && payBy !== undefined;
  const [now, setNow] = useState(monotonicNow);
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setInterval(() => setNow(monotonicNow()), 250);
    return () => clearInterval(timer);
  }, [isWaiting]);

  const seconds = isWaiting ? Math.ceil((payBy - now) / 1_000) : undefined;
  const isOver = seconds !== undefined && seconds <= 0 && seconds > -GRACE_SECONDS;
  useReadWhile(isOver, readAgain);
  return { seconds: seconds !== undefined && seconds > 0 ? seconds : undefined, isOver };
}

/** Reads the order every 2 s, faster than the normal reads of a screen, while something is about to change. */
export function useReadWhile(active: boolean, readAgain: () => Promise<unknown>): void {
  const read = useEffectEvent(() => void readAgain());
  useEffect(() => {
    if (!active) return;
    read();
    const timer = setInterval(() => read(), READ_MS);
    return () => clearInterval(timer);
  }, [active]);
}

/** "12:34", and "0:09" */
export const formatSeconds = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
