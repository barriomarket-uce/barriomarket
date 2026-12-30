// The changes of price of freshness.ts, without knowing Strapi or Kong.
import type { Sample } from './evaluate.js';

/** 50 requests per second at most: half of the limit of Kong for one address. */
const POLL_MS = 20;

export interface PriceEditor {
  /** The published price. It fails when the product has a draft with other changes: this would publish them. */
  current(): Promise<string>;
  publish(price: string): Promise<void>;
}

export interface MeasureOptions {
  editor: PriceEditor;
  /** The price that the customers see. */
  read(): Promise<string>;
  changes: number;
  signal: AbortSignal;
  /** How long to wait for a change. Above the 60 s of the safety net, to know if only that one worked. */
  timeoutMs?: number;
  onSample?(sample: Sample): void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Cents above the original, never two equal in a row nor equal to the original. */
export function priceOf(original: string, change: number): string {
  return ((Math.round(Number(original) * 100) + change) / 100).toFixed(2);
}

async function waitFor(price: string, { read, signal, timeoutMs = 70_000 }: MeasureOptions): Promise<number | null> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    signal.throwIfAborted();
    if ((await read()) === price) return performance.now();
    await sleep(POLL_MS);
  }
  return null;
}

/** Whatever happens after the first change, the price ends as it was. */
export async function measureChanges(options: MeasureOptions): Promise<{ samples: Sample[]; problems: string[] }> {
  const { editor, changes, signal, onSample } = options;
  const samples: Sample[] = [];
  const problems: string[] = [];
  const original = await editor.current();
  // Also fills the cache: every change finds it full
  if ((await waitFor(original, options)) === null) throw new Error('The API does not have the price of Strapi');
  try {
    for (let change = 1; change <= changes; change += 1) {
      signal.throwIfAborted();
      const price = priceOf(original, change);
      const sentAt = performance.now();
      await editor.publish(price);
      const answeredAt = performance.now();
      const seenAt = await waitFor(price, options);
      const since = (start: number) => (seenAt === null ? null : Math.round((seenAt - start) * 10) / 10);
      const sample = { price, visibleMs: since(answeredAt), fromRequestMs: since(sentAt) };
      samples.push(sample);
      onSample?.(sample);
    }
  } catch (error) {
    problems.push(signal.aborted ? 'Interrupted' : (error as Error).message);
  }
  try {
    await editor.publish(original);
    if ((await editor.current()) !== original) throw new Error('Strapi has another price');
  } catch (error) {
    problems.push(`The price was NOT restored to ${original}: ${(error as Error).message}`);
  }
  return { samples, problems };
}
