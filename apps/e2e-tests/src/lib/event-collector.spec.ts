import { describe, expect, it } from 'vitest';
import { headerText } from './event-collector.js';

describe('headerText', () => {
  it('decodes Buffer, string and list headers', () => {
    expect(headerText({ eventType: Buffer.from('OrderPaid') }, 'eventType')).toBe('OrderPaid');
    expect(headerText({ eventType: 'OrderAccepted' }, 'eventType')).toBe('OrderAccepted');
    expect(headerText({ eventType: [Buffer.from('OrderCreated'), Buffer.from('x')] }, 'eventType')).toBe('OrderCreated');
  });

  it('returns undefined for a missing header', () => {
    expect(headerText({}, 'eventType')).toBeUndefined();
    expect(headerText(undefined, 'eventType')).toBeUndefined();
  });
});
