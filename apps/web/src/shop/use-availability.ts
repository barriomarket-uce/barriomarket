import { useObservable } from '../state/use-observable';
import { type Availability, unitsLeftOf } from './availability';
import { useReads } from './use-catalog';

/** What is left of the products of a store. Without one it reads nothing. Opening the screen always reads. */
export function useUnitsLeft(availability: Availability, tenantId: string | undefined): (productId: string) => number | undefined {
  const read = (maxAgeMs?: number) => {
    if (tenantId !== undefined) void availability.read(tenantId, maxAgeMs);
  };
  useReads(
    tenantId,
    () => read(0),
    () => read(),
  );
  const stores = useObservable(availability);
  return (productId) => unitsLeftOf(stores, tenantId, productId);
}
