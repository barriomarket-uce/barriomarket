import { describe, expect, it } from 'vitest';
import { tenantOf } from './gateway-session.js';

const tokenWith = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;

describe('tenantOf', () => {
  it('reads the tenant of a merchant', () => {
    expect(tenantOf(tokenWith({ sub: 'ñ', tenant_id: 't-1' }))).toBe('t-1');
  });

  it('refuses a token without one', () => {
    expect(() => tenantOf(tokenWith({ sub: 'customer' }))).toThrow('no tenant_id');
  });
});
