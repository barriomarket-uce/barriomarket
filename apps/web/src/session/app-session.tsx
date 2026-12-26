'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { ApiClient } from '../api/api-client';
import { type Fetch, NetworkError, TimeoutError } from '../api/errors';
import { loadPublicConfig } from '../config/public-config';
import { serverUrl } from '../config/server-url';
import { forgetCarts } from '../shop/cart';
import { SplashScreen } from '../ui/splash-screen';
import { UnavailableScreen } from '../ui/unavailable-screen';
import { CognitoClient } from './cognito';
import { Session, type SessionState } from './session';

interface Services {
  session: Session;
  /** The only way to call the API */
  api: ApiClient;
}

const ServicesContext = createContext<Services | undefined>(undefined);

/** "Sin conexión" is only for when there is no network. */
const reasonOf = (error: unknown) => (error instanceof NetworkError && !(error instanceof TimeoutError) ? 'offline' : 'server');

type Start = { status: 'starting' } | { status: 'failed'; reason: 'offline' | 'server'; retrying: boolean } | { status: 'ready'; services: Services };

const browserFetch: Fetch = (url, init) => window.fetch(url, init);

/** Reads the public configuration and continues the session of the tab. */
async function start(): Promise<Services> {
  const server = serverUrl();
  const config = await loadPublicConfig(server, browserFetch);
  const session = new Session(new CognitoClient(config.cognito, browserFetch), window.sessionStorage);
  await session.restore();
  // From any screen. A session that expires keeps the cart: the same user comes back to it
  session.subscribe(() => {
    const state = session.getState();
    if (state.status === 'signed-out' && state.ended === 'by-user') forgetCarts(window.sessionStorage);
  });
  return { session, api: new ApiClient(server, session, browserFetch) };
}

/** Shows SHR-01 while the app starts and SHR-07 when it cannot; then, the screen of the route. */
export function AppSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Start>({ status: 'starting' });

  const attempt = useCallback((isCurrent: () => boolean) => {
    start().then(
      (services) => isCurrent() && setState({ status: 'ready', services }),
      (error: unknown) =>
        isCurrent() &&
        setState({ status: 'failed', reason: reasonOf(error), retrying: false }),
    );
  }, []);

  useEffect(() => {
    let mounted = true;
    attempt(() => mounted);
    return () => {
      mounted = false;
    };
  }, [attempt]);

  if (state.status === 'starting') return <SplashScreen />;
  if (state.status === 'failed') {
    const retry = () => {
      setState({ ...state, retrying: true });
      attempt(() => true);
    };
    return <UnavailableScreen reason={state.reason} retrying={state.retrying} onRetry={retry} />;
  }
  return <ServicesContext value={state.services}>{children}</ServicesContext>;
}

function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('Outside AppSessionProvider');
  return services;
}

export function useSession(): { session: Session; state: SessionState } {
  const { session } = useServices();
  return { session, state: useSyncExternalStore(session.subscribe, session.getState, session.getState) };
}

export function useApi(): ApiClient {
  return useServices().api;
}
