import { expect, it } from 'vitest';
import { percentile } from './percentile.js';

it('percentile takes the sample of the rank, in any order', () => {
  const samples = Array.from({ length: 100 }, (_, i) => 100 - i);
  expect(percentile(0.95, samples)).toBe(95);
  expect(percentile(0.5, [30, 10, 20])).toBe(20);
  expect(percentile(0.99, [7])).toBe(7);
  expect(percentile(0.5, [])).toBeNaN();
});
