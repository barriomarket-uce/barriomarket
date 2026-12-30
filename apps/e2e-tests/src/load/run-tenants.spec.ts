import { describe, expect, it } from 'vitest';
import { tenantPrefix } from './run-tenants.js';

describe('tenantPrefix', () => {
  it('is the start of a UUID and depends only on the run', () => {
    // SHA-256 of "abc", a published test vector
    expect(tenantPrefix('abc')).toBe('ba7816bf-8f01-');
    expect(tenantPrefix('abd')).not.toBe(tenantPrefix('abc'));
  });
});
