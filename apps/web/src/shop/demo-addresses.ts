import type { GeoPoint } from '../map/geo';

export interface DemoAddress {
  id: string;
  label: string;
  street: string;
  location: GeoPoint;
}

/** The browser gives no location over HTTP, so the delivery goes to one of these. They are street corners, not homes. */
export const DEMO_ADDRESSES: readonly DemoAddress[] = [
  { id: 'casa', label: 'Casa', street: 'Guanguiltagua y Arosemena Tola, Batán Alto', location: { lat: -0.17765, lon: -78.47215 } },
  { id: 'oficina', label: 'Oficina', street: 'Av. 6 de Diciembre y Av. Portugal, Iñaquito', location: { lat: -0.18213, lon: -78.47866 } },
  { id: 'familia', label: 'Familia', street: 'Av. Eloy Alfaro y José Correa, Iñaquito', location: { lat: -0.17732, lon: -78.47355 } },
];
