import { HttpError, SessionEndedError } from '../api/errors';
import type { InventoryApi, StockLevel } from '../inventory/inventory-api';
import { CognitoError } from '../session/cognito';
import { Observable } from '../state/observable';
import { type PageVisibility, Poller } from '../state/poller';

const EVERY_MS = 15_000;
/** A change that started has 2 s in the database, and the service answers after 2.5 s: before this, a read may miss it */
const CHECK_AFTER_MS = 2_000;

export type Wanted = { available: number; expected: number } | { soldOut: boolean };

export type ChangeFailure =
  /** 409: somebody else changed the units */
  | 'changed'
  /** Nobody knew if it was saved. The stock was read again, and it is not as the user wanted */
  | 'not-seen'
  | 'not-registered'
  | 'forbidden'
  | 'refused';

export type ChangeState =
  | { step: 'saving' }
  /** Nobody knows if it was saved: the stock is about to be read */
  | { step: 'checking' }
  /** The stock could not be read either: until then it cannot be changed again */
  | { step: 'unchecked' }
  /** now: the available units, when they are the reason */
  | { step: 'failed'; reason: ChangeFailure; now?: number };

/** The last change of a product, until it is saved. */
export type StockChange = ChangeState & { wanted: Wanted };

export interface StockState {
  /** failed: there is nothing to show, and the last read failed */
  status: 'loading' | 'failed' | 'ready';
  /** The last read failed: the stock is the one of before */
  stale: boolean;
  /** By SKU. A product that is missing has no stock registered */
  levels: ReadonlyMap<string, StockLevel>;
  changes: ReadonlyMap<string, StockChange>;
}

interface Snapshot {
  levels: StockLevel[];
  request: number;
}

interface Pending {
  wanted: Wanted;
  /** Only a read that starts after this request can tell what happened. Missing until the result is unknown */
  checkFrom?: number;
  finish: (isSaved: boolean) => void;
}

export const isBusy = (change: StockChange | undefined): boolean => change !== undefined && change.step !== 'failed';

const isAsWanted = (wanted: Wanted, level: StockLevel | undefined) =>
  'soldOut' in wanted ? level?.soldOut === wanted.soldOut : level?.available === wanted.available;

/** Only these say that nothing was changed. Anything else, also an answer that cannot be read, leaves the doubt. */
function failureOf(error: unknown): ChangeFailure | undefined {
  // The request was never sent
  if (error instanceof SessionEndedError || error instanceof CognitoError) return 'refused';
  if (!(error instanceof HttpError) || error.status >= 500 || error.status === 408) return undefined;
  if (error.status === 403) return 'forbidden';
  if (error.code === 'STOCK_CHANGED') return 'changed';
  if (error.code === 'STOCK_NOT_REGISTERED') return 'not-registered';
  return 'refused';
}

/**
 * The stock of the store, and its changes, one at a time for each product. It never repeats a change by itself. Between
 * two answers, the one with the newest updatedAt wins, whatever the order in which they arrive.
 */
export class StoreStock extends Observable<StockState> {
  private readonly poller: Poller<Snapshot>;
  private readonly pending = new Map<string, Pending>();
  /** The request that gave each level */
  private readonly requestOf = new Map<string, number>();
  private requests = 0;

  constructor(
    private readonly api: Pick<InventoryApi, 'stock' | 'setAvailable' | 'setSoldOut'>,
    visibility?: PageVisibility,
  ) {
    super({ status: 'loading', stale: false, levels: new Map(), changes: new Map() });
    this.poller = new Poller(
      {
        read: (signal) => this.request(signal),
        accept: (snapshot) => this.accept(snapshot),
        fail: () => this.fail(),
        everyMs: EVERY_MS,
      },
      visibility,
    );
  }

  /** Reads it again and again while the page is visible. */
  start(): void {
    this.poller.start();
  }

  stop(): void {
    this.poller.stop();
  }

  /** A new read, also while nothing reads periodically. Whether it worked. */
  async read(): Promise<boolean> {
    if (this.getState().status === 'failed') this.update({ status: 'loading' });
    try {
      this.accept(await this.request());
      return true;
    } catch {
      this.fail();
      return false;
    }
  }

  setAvailable(sku: string, available: number, expected: number): Promise<boolean> {
    return this.run(sku, { available, expected }, () => this.api.setAvailable(sku, available, expected));
  }

  setSoldOut(sku: string, soldOut: boolean): Promise<boolean> {
    return this.run(sku, { soldOut }, () => this.api.setSoldOut(sku, soldOut));
  }

  /** Reads the stock after a change whose result nobody knows. It changes nothing. */
  async review(sku: string): Promise<void> {
    const change = this.getState().changes.get(sku);
    if (change?.step !== 'unchecked') return;
    this.show(sku, { ...change, step: 'checking' });
    await this.check(sku);
  }

  /** The user has read why it failed. */
  dismiss(sku: string): void {
    if (this.getState().changes.get(sku)?.step === 'failed') this.show(sku, undefined);
  }

  /** True once it is saved, and false once it is known that it is not. Without effect while another one is on its way. */
  private run(sku: string, wanted: Wanted, send: () => Promise<StockLevel>): Promise<boolean> {
    if (this.pending.has(sku)) return Promise.resolve(false);
    return new Promise((finish) => {
      this.pending.set(sku, { wanted, finish });
      this.show(sku, { step: 'saving', wanted });
      void this.send(sku, send);
    });
  }

  private async send(sku: string, send: () => Promise<StockLevel>): Promise<void> {
    const request = ++this.requests;
    try {
      const level = await send();
      this.keep([level], request);
      this.end(sku);
    } catch (error) {
      const reason = failureOf(error);
      if (reason === 'changed') return this.explainChange(sku, error as HttpError);
      if (reason) return this.end(sku, { step: 'failed', reason });
      const change = this.pending.get(sku);
      if (!change) return;
      this.show(sku, { step: 'checking', wanted: change.wanted });
      const wait = error instanceof HttpError ? (error.retryAfterMs ?? 0) : 0;
      await new Promise((resolve) => setTimeout(resolve, Math.max(wait, CHECK_AFTER_MS)));
      change.checkFrom = this.requests;
      await this.check(sku);
    }
  }

  /** The units are not the expected ones. If they are the wanted ones, somebody did it, or this same request did. */
  private async explainChange(sku: string, error: HttpError): Promise<void> {
    const wanted = this.pending.get(sku)?.wanted;
    const now = error.problem?.['available'];
    await this.read();
    if (!wanted || !('available' in wanted) || typeof now !== 'number') return this.end(sku, { step: 'failed', reason: 'refused' });
    this.end(sku, now === wanted.available ? undefined : { step: 'failed', reason: 'changed', now });
  }

  private async check(sku: string): Promise<void> {
    await this.read();
    const change = this.pending.get(sku);
    if (change) this.show(sku, { step: 'unchecked', wanted: change.wanted });
  }

  private async request(signal?: AbortSignal): Promise<Snapshot> {
    const request = ++this.requests;
    return { levels: await this.api.stock(signal), request };
  }

  private accept(snapshot: Snapshot): Snapshot {
    this.keep(snapshot.levels, snapshot.request);
    this.update({ status: 'ready', stale: false });
    // Any read that is late enough tells what happened with a change, also a periodic one
    for (const [sku, { wanted, checkFrom }] of this.pending) {
      if (checkFrom === undefined || snapshot.request <= checkFrom) continue;
      const level = this.getState().levels.get(sku);
      this.end(sku, isAsWanted(wanted, level) ? undefined : { step: 'failed', reason: 'not-seen', now: level?.available ?? 0 });
    }
    return snapshot;
  }

  private fail(): 'back-off' {
    const { status } = this.getState();
    this.update(status === 'ready' ? { stale: true } : { status: 'failed' });
    return 'back-off';
  }

  private keep(levels: readonly StockLevel[], request: number): void {
    const known = new Map(this.getState().levels);
    for (const level of levels) {
      const last = known.get(level.sku);
      const isNewer = !last || level.updatedAt > last.updatedAt;
      if (!isNewer && (level.updatedAt < last.updatedAt || request < (this.requestOf.get(level.sku) ?? 0))) continue;
      known.set(level.sku, level);
      this.requestOf.set(level.sku, request);
    }
    this.update({ levels: known });
  }

  private end(sku: string, failure?: Extract<ChangeState, { step: 'failed' }>): void {
    const change = this.pending.get(sku);
    if (!change) return;
    this.pending.delete(sku);
    this.show(sku, failure && { ...failure, wanted: change.wanted });
    change.finish(failure === undefined);
  }

  private show(sku: string, change: StockChange | undefined): void {
    const changes = new Map(this.getState().changes);
    if (change) changes.set(sku, change);
    else changes.delete(sku);
    this.update({ changes });
  }

  private update(changes: Partial<StockState>): void {
    this.change({ ...this.getState(), ...changes });
  }
}
