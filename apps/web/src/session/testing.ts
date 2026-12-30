import { vi } from 'vitest';
import type { CognitoClient } from './cognito';

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Unsigned access token with the claims that the app reads. */
export function fakeToken(groups: string[], id = 't1', username = 'demo', more: Record<string, unknown> = {}): string {
  return `${encode({ alg: 'none' })}.${encode({ username, 'cognito:groups': groups, jti: id, ...more })}.signature`;
}

export function fakeCognito() {
  return {
    signIn: vi.fn<CognitoClient['signIn']>(),
    refresh: vi.fn<CognitoClient['refresh']>(),
    revoke: vi.fn<CognitoClient['revoke']>(async () => undefined),
  };
}
