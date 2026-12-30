import type { NewOrder } from '../orders/orders-api';

export const ATTEMPT_PREFIX = 'bm.order.';

/** An order that was sent, or is about to be, until it exists. */
export interface Attempt {
  /** Idempotency-Key of the order */
  key: string;
  /** Missing until the store is read. From then on it is part of the request, and does not change */
  tenantId?: string;
  order: NewOrder;
  /** It was sent, and nobody knows if it arrived */
  uncertain: boolean;
  /** So was an earlier order with another content, and so with another key */
  earlierUncertain: boolean;
}

/** Version 4 UUID. crypto.randomUUID does not exist without HTTPS, and getRandomValues does. */
export function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function isAttempt(value: unknown): value is Attempt {
  const { key, order } = (value ?? {}) as Partial<Attempt>;
  return typeof key === 'string' && Array.isArray(order?.lines) && typeof order.street === 'string' && typeof order.reference === 'string';
}

/** The attempt of a user in this tab, next to their cart: it survives a reload. */
export class AttemptStore {
  private readonly storageKey: string;

  constructor(
    private readonly storage: Storage,
    username: string,
  ) {
    this.storageKey = ATTEMPT_PREFIX + username;
  }

  read(): Attempt | undefined {
    try {
      const value: unknown = JSON.parse(this.storage.getItem(this.storageKey) ?? 'null');
      return isAttempt(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  start(attempt: Attempt): void {
    this.storage.setItem(this.storageKey, JSON.stringify(attempt));
  }

  /** If the user signed out meanwhile there is nothing to update, and it must not come back. */
  update(attempt: Attempt): void {
    if (this.storage.getItem(this.storageKey) !== null) this.start(attempt);
  }

  forget(): void {
    this.storage.removeItem(this.storageKey);
  }
}
