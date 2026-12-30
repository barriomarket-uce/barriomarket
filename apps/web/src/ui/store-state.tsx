import type { Store } from '../shop/catalog';
import { formatOpening } from './dates';
import { Chip } from './status-chip';

/** "a las 11:00". Undefined when nobody knows it, or when that time passed after the last read. */
function nextOpening({ opensAt }: Pick<Store, 'opensAt'>, now: Date): string | undefined {
  return opensAt && opensAt > now ? formatOpening(opensAt, now) : undefined;
}

/** "La tienda está cerrada. Abre a las 11:00." */
export function closedText(store: Pick<Store, 'opensAt'>, now: Date): string {
  const opening = nextOpening(store, now);
  return opening ? `La tienda está cerrada. Abre ${opening}.` : 'La tienda está cerrada.';
}

export function StoreState({ store, now }: { store: Pick<Store, 'open' | 'opensAt'>; now: Date }) {
  if (store.open) return <Chip tone="delivered">Abierto</Chip>;
  const opening = nextOpening(store, now);
  return <Chip tone="cancelled">{opening ? `Cerrado · abre ${opening}` : 'Cerrado'}</Chip>;
}
