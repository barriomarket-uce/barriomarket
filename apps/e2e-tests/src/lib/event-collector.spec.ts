import { describe, expect, it } from 'vitest';
import { headersText, headerText } from './event-collector.js';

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

describe('headersText', () => {
  it('decodes every header of a record', () => {
    expect(
      headersText({
        eventId: Buffer.from('e-1'),
        orderId: 'o-1',
        correlationId: [Buffer.from('corr-1')],
        causationId: undefined,
      }),
    ).toEqual({ eventId: 'e-1', orderId: 'o-1', correlationId: 'corr-1' });
  });

  it('returns an empty object without headers', () => {
    expect(headersText(undefined)).toEqual({});
  });
});
