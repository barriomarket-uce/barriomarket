import { useState } from 'react';
import { useApi } from '../session/app-session';
import { TrackingApi } from '../tracking/tracking-api';

/** Not in CustomerProvider, which every screen loads: only the order needs it. */
export function useTracking(): TrackingApi {
  const api = useApi();
  return useState(() => new TrackingApi(api))[0];
}
