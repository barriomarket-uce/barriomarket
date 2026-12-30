import { createHmac } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { CatalogServiceLink } from './settings';

const TYPES = new Set(['api::store.store', 'api::category.category', 'api::product.product']);
/** Strapi emits them after the transaction is committed, one per document, also for the bulk actions. */
const EVENTS = ['entry.create', 'entry.update', 'entry.delete', 'entry.publish', 'entry.unpublish'];
const PATH = '/internal/catalog/changes';
const TIMEOUT_MS = 1000;
const RETRY_DELAYS_MS = [100, 200, 400, 800, 1600];

/** libs/contracts/http/catalog-change-notice.md */
export function sign(key: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex')}`;
}

type Log = Pick<Core.Strapi['log'], 'error'>;

/**
 * Tells catalog-service that the catalog changed. The webhooks of Strapi do not sign the body and do not try again
 * (ADR-018). The editor never waits: a notice that is lost costs the expiry of the cache, 60 seconds.
 */
export class ChangeNotifier {
  private readonly url: string;
  private readonly key: string;
  private pending = 0;
  private sending: Promise<void> | null = null;

  constructor(
    { url, noticeKey }: Pick<CatalogServiceLink, 'url' | 'noticeKey'>,
    private readonly log: Log,
    private readonly retryDelaysMs: readonly number[] = RETRY_DELAYS_MS,
  ) {
    this.url = new URL(PATH, url).href;
    this.key = noticeKey;
  }

  /**
   * The first change leaves at once. The ones that arrive while it is being sent leave together after it, because
   * catalog-service may have read the catalog before them.
   */
  notify(): void {
    this.pending += 1;
    this.sending ??= this.drain();
  }

  /** Resolves when there is nothing left to send. */
  async idle(): Promise<void> {
    await this.sending;
  }

  private async drain(): Promise<void> {
    while (this.pending > 0) {
      const changes = this.pending;
      this.pending = 0;
      await this.deliver(changes);
    }
    // In the same step as the last check: a change cannot arrive between them and be left waiting
    this.sending = null;
  }

  private async deliver(changes: number): Promise<void> {
    let problem = '';
    for (const delay of [0, ...this.retryDelaysMs]) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      problem = await this.send(JSON.stringify({ changes }));
      if (!problem) return;
    }
    this.log.error(`catalog-service was not told about ${changes} changes: ${problem}. They will show when its cache expires.`);
  }

  /** The reason of the failure, empty when there is none. */
  private async send(body: string): Promise<string> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Catalog-Timestamp': timestamp,
          'X-Catalog-Signature': sign(this.key, timestamp, body),
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.arrayBuffer();
      return response.ok ? '' : `status ${response.status}`;
    } catch (error) {
      const { message, cause } = error as Error;
      return cause instanceof Error ? cause.message || message : message;
    }
  }
}

export function notifyChanges(strapi: Core.Strapi, notifier: ChangeNotifier): void {
  for (const event of EVENTS) {
    strapi.eventHub.on(event, async ({ uid }: { uid?: string }) => {
      if (uid && TYPES.has(uid)) notifier.notify();
    });
  }
  // The changes of a Strapi that stopped before it could tell them
  notifier.notify();
}
