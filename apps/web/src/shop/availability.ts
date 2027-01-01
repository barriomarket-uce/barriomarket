import type { UnitsLeft } from '../inventory/inventory-api';
import { Observable } from '../state/observable';
import { FRESH_MS } from './catalog-reader';

/**
 * What is left in the stores that this page shows, by tenant. It only informs: the server decides when the order is
 * placed. When inventory-service does not answer, what there was is forgotten, so old units never stop a purchase.
 */
export class Availability extends Observable<ReadonlyMap<string, UnitsLeft>> {
  private readonly reading = new Map<string, Promise<void>>();
  private readonly readAt = new Map<string, number>();

  constructor(private readonly ask: (tenantId: string) => Promise<UnitsLeft>) {
    super(new Map());
  }

  /** Reads it if there is nothing, or if it is that old. With 0 it always asks. Two that need the same share one request. */
  read(tenantId: string, maxAgeMs = FRESH_MS): Promise<void> {
    const inProgress = this.reading.get(tenantId);
    if (inProgress) return inProgress;
    if (this.getState().has(tenantId) && Date.now() - (this.readAt.get(tenantId) ?? 0) < maxAgeMs) return Promise.resolve();
    const reading = this.ask(tenantId)
      .then(
        (units) => {
          this.readAt.set(tenantId, Date.now());
          this.set(tenantId, units);
        },
        () => this.set(tenantId, undefined),
      )
      .finally(() => this.reading.delete(tenantId));
    this.reading.set(tenantId, reading);
    return reading;
  }

  private set(tenantId: string, units: UnitsLeft | undefined): void {
    const stores = new Map(this.getState());
    if (units) stores.set(tenantId, units);
    else stores.delete(tenantId);
    this.change(stores);
  }
}

/** Units of a product that are left: 0 is sold out. Undefined when there are more than a few, or when nobody knows. */
export function unitsLeftOf(stores: ReadonlyMap<string, UnitsLeft>, tenantId: string | undefined, productId: string): number | undefined {
  const units = tenantId === undefined ? undefined : stores.get(tenantId);
  if (!units) return undefined;
  // The server sells no product without stock registered
  return units.has(productId) ? units.get(productId) : 0;
}
