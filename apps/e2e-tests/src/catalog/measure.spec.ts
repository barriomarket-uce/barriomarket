import { beforeEach, describe, expect, it } from 'vitest';
import { evaluate, LIMIT_MS } from './evaluate.js';
import { measureChanges, priceOf } from './measure.js';

describe('changes of price', () => {
  let published: string[];
  let abort: AbortController;
  const editor = {
    current: async () => published.at(-1) as string,
    publish: async (price: string) => void published.push(price),
  };
  const read = async () => published.at(-1) as string;

  beforeEach(() => {
    published = ['0.35'];
    abort = new AbortController();
  });

  it('measures every change and restores the price', async () => {
    const { samples, problems } = await measureChanges({ editor, read, changes: 3, signal: abort.signal });
    expect(published).toEqual(['0.35', '0.36', '0.37', '0.38', '0.35']);
    expect(samples.map(({ price }) => price)).toEqual(['0.36', '0.37', '0.38']);
    for (const { visibleMs, fromRequestMs } of samples) expect(fromRequestMs).toBeGreaterThanOrEqual(visibleMs as number);
    expect(problems).toEqual([]);
  });

  it('restores it after an error of the API', async () => {
    const failing = async () => {
      if (published.length > 2) throw new Error('503');
      return read();
    };
    const { samples, problems } = await measureChanges({ editor, read: failing, changes: 5, signal: abort.signal });
    expect(samples).toHaveLength(1);
    expect(published.at(-1)).toBe('0.35');
    expect(problems).toEqual(['503']);
  });

  it('restores it after an interruption', async () => {
    const { problems } = await measureChanges({ editor, read, changes: 5, signal: abort.signal, onSample: () => abort.abort() });
    expect(published).toEqual(['0.35', '0.36', '0.35']);
    expect(problems).toEqual(['Interrupted']);
  });

  it('a change that does not show has no time, and a price that is not restored is a problem', async () => {
    const stuck = {
      current: editor.current,
      publish: async (price: string) => {
        if (price === '0.35') throw new Error('Strapi returned 500');
        await editor.publish(price);
      },
    };
    const { samples, problems } = await measureChanges({ editor: stuck, read: async () => '0.35', changes: 1, signal: abort.signal, timeoutMs: 50 });
    expect(samples).toEqual([{ price: '0.36', visibleMs: null, fromRequestMs: null }]);
    expect(problems).toEqual(['The price was NOT restored to 0.35: Strapi returned 500']);
  });

  it('adds cents without errors of decimals', () => {
    expect([1, 5, 70].map((change) => priceOf('0.35', change))).toEqual(['0.36', '0.40', '1.05']);
  });
});

describe('verdict', () => {
  const sample = (visibleMs: number | null) => ({ price: '1.00', visibleMs, fromRequestMs: visibleMs });
  const verdict = (samples: (number | null)[], expected = samples.length, problems: string[] = []) =>
    evaluate({ sku: 'SKU', startedAt: '', expected, samples: samples.map(sample), problems });

  it('passes only when every change is below the limit', () => {
    expect(verdict([30, 10, 20])).toMatchObject({ passed: true, medianMs: 20, maxMs: 30, limitMs: 1000 });
    expect(verdict([10, LIMIT_MS]).passed).toBe(false);
    expect(verdict([10, null]).passed).toBe(false);
    expect(verdict([10], 2).passed).toBe(false);
    expect(verdict([10], 1, ['Interrupted']).passed).toBe(false);
    expect(verdict([], 0, ['x'])).toMatchObject({ medianMs: null, maxMs: null });
  });
});
