import { describe, expect, it } from 'vitest';
import { CourierStateReader } from './courier-state.js';

function reader(hashes: Record<string, Record<string, string>>, strings: Record<string, string>): CourierStateReader {
  return new CourierStateReader({
    hGet: async (key, field) => hashes[key]?.[field],
    get: async (key) => strings[key] ?? null,
    close: async () => undefined,
  });
}

describe('CourierStateReader', () => {
  it('reads the active trip, the load and the lock of the courier', async () => {
    const couriers = reader({ 'fleet:courier:c-1': { trip: 't-1', load: '1' } }, { 'fleet:lock:courier:c-1': 't-2' });
    expect(await couriers.read('c-1')).toEqual({ trip: 't-1', load: '1', lock: 't-2' });
  });

  it('returns null for what is not set', async () => {
    const couriers = reader({ 'fleet:courier:c-1': { load: '0' } }, {});
    expect(await couriers.read('c-1')).toEqual({ trip: null, load: '0', lock: null });
    expect(await couriers.read('c-2')).toEqual({ trip: null, load: null, lock: null });
  });
});
