'use client';

import { useEffect, useEffectEvent } from 'react';
import { Button } from './button';
import { MessageScreen } from './message-screen';

const RETRY_EVERY_MS = 10_000;

interface UnavailableScreenProps {
  reason: 'offline' | 'server';
  retrying: boolean;
  onRetry: () => void;
}

/** SHR-07: the app cannot start. It retries by itself while it is open. */
export function UnavailableScreen({ reason, retrying, onRetry }: UnavailableScreenProps) {
  const retry = useEffectEvent(onRetry);
  useEffect(() => {
    if (retrying) return;
    const timer = setTimeout(() => retry(), RETRY_EVERY_MS);
    return () => clearTimeout(timer);
  }, [retrying]);
  return (
    <MessageScreen
      icon="no-signal"
      title={reason === 'offline' ? 'Sin conexión' : 'Algo no salió bien'}
      text={
        reason === 'offline'
          ? 'Revisa tu internet. Lo intentaremos de nuevo en unos segundos.'
          : 'Nuestro servicio no responde. Lo intentaremos de nuevo en unos segundos.'
      }
    >
      <Button busy={retrying} onClick={onRetry}>
        Reintentar
      </Button>
    </MessageScreen>
  );
}
