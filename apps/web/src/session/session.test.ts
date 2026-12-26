import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NetworkError, SessionEndedError } from '../api/errors';
import { CognitoError } from './cognito';
import { Session } from './session';
import { fakeCognito, fakeToken } from './testing';

const FIRST = fakeToken(['CUSTOMER'], 'first');
const SECOND = fakeToken(['CUSTOMER'], 'second');
const HOUR = { expiresInSeconds: 3600 };

let cognito: ReturnType<typeof fakeCognito>;
let clock: number;
let session: Session;

beforeEach(() => {
  cognito = fakeCognito();
  clock = 0;
  session = new Session(cognito, sessionStorage, () => clock);
  cognito.signIn.mockResolvedValue({ accessToken: FIRST, refreshToken: 'refresh-1', ...HOUR });
  cognito.refresh.mockResolvedValue({ accessToken: SECOND, ...HOUR });
});

describe('sign in', () => {
  test('keeps only the refresh token in the storage of the tab', async () => {
    const user = await session.signIn('ana', 'the-password');
    expect(user).toEqual({ username: 'demo', roles: ['CUSTOMER'] });
    expect(session.getState()).toEqual({ status: 'signed-in', user });
    expect(Object.entries(sessionStorage)).toEqual([['bm.refresh-token', 'refresh-1']]);
    expect(localStorage).toHaveLength(0);
  });

  test('a failure leaves no session', async () => {
    cognito.signIn.mockRejectedValue(new CognitoError('NotAuthorizedException', '', 400));
    await expect(session.signIn('ana', 'bad')).rejects.toThrow(CognitoError);
    expect(session.getState().status).toBe('signed-out');
    expect(sessionStorage).toHaveLength(0);
  });
});

describe('renewal', () => {
  test('the token is reused until one minute before it expires', async () => {
    await session.signIn('ana', 'p');
    clock = 3540_000 - 1;
    expect(await session.accessToken()).toBe(FIRST);
    clock = 3540_000;
    expect(await session.accessToken()).toBe(SECOND);
    expect(cognito.refresh).toHaveBeenCalledExactlyOnceWith('refresh-1');
  });

  test('a token shorter than the margin is not renewed on every request', async () => {
    cognito.signIn.mockResolvedValue({ accessToken: FIRST, refreshToken: 'r', expiresInSeconds: 30 });
    await session.signIn('ana', 'p');
    clock = 14_000;
    expect(await session.accessToken()).toBe(FIRST);
  });

  test('simultaneous requests share one renewal', async () => {
    await session.signIn('ana', 'p');
    clock = 3600_000;
    const tokens = await Promise.all([session.accessToken(), session.accessToken(), session.replacementFor(FIRST)]);
    expect(tokens).toEqual([SECOND, SECOND, SECOND]);
    expect(cognito.refresh).toHaveBeenCalledTimes(1);
  });

  test('a 401 that arrives after the renewal of another request does not renew again', async () => {
    await session.signIn('ana', 'p');
    await session.replacementFor(FIRST);
    expect(await session.replacementFor(FIRST)).toBe(SECOND);
    expect(cognito.refresh).toHaveBeenCalledTimes(1);
  });

  test('a refused refresh token ends the session', async () => {
    await session.signIn('ana', 'p');
    cognito.refresh.mockRejectedValue(new CognitoError('NotAuthorizedException', 'Refresh Token has been revoked', 400));
    await expect(session.replacementFor(FIRST)).rejects.toThrow(SessionEndedError);
    expect(session.getState()).toEqual({ status: 'signed-out', ended: 'expired' });
    expect(sessionStorage).toHaveLength(0);
  });

  test.each([
    ['no network', new NetworkError('x')],
    ['throttling', new CognitoError('TooManyRequestsException', '', 400)],
    ['a failure of Cognito', new CognitoError('InternalErrorException', '', 500)],
  ])('%s keeps the session, and the next request tries again', async (_, error) => {
    await session.signIn('ana', 'p');
    cognito.refresh.mockRejectedValueOnce(error);
    await expect(session.replacementFor(FIRST)).rejects.toBe(error);
    expect(session.getState().status).toBe('signed-in');
    expect(await session.replacementFor(FIRST)).toBe(SECOND);
  });
});

describe('restore after a reload', () => {
  test('uses the refresh token of the tab', async () => {
    sessionStorage.setItem('bm.refresh-token', 'saved');
    await session.restore();
    expect(cognito.refresh).toHaveBeenCalledExactlyOnceWith('saved');
    expect(session.getState().status).toBe('signed-in');
  });

  test('without a refresh token there is no call', async () => {
    await session.restore();
    expect(cognito.refresh).not.toHaveBeenCalled();
    expect(session.getState()).toEqual({ status: 'signed-out' });
  });

  test('a refresh token that is no longer valid is not an error of the app', async () => {
    sessionStorage.setItem('bm.refresh-token', 'old');
    cognito.refresh.mockRejectedValue(new CognitoError('NotAuthorizedException', '', 400));
    await session.restore();
    expect(session.getState()).toEqual({ status: 'signed-out', ended: 'expired' });
  });

  test('without network it fails and keeps the refresh token', async () => {
    sessionStorage.setItem('bm.refresh-token', 'saved');
    cognito.refresh.mockRejectedValue(new NetworkError('x'));
    await expect(session.restore()).rejects.toThrow(NetworkError);
    expect(sessionStorage.getItem('bm.refresh-token')).toBe('saved');
  });
});

describe('sign out', () => {
  test('revokes the refresh token, and ends the session even without network', async () => {
    await session.signIn('ana', 'p');
    cognito.revoke.mockRejectedValue(new NetworkError('x'));
    await session.signOut();
    expect(cognito.revoke).toHaveBeenCalledExactlyOnceWith('refresh-1');
    expect(session.getState()).toEqual({ status: 'signed-out', ended: 'by-user' });
    expect(sessionStorage).toHaveLength(0);
    await expect(session.accessToken()).rejects.toThrow(SessionEndedError);
  });

  test('a renewal that ends after it does not bring the session back', async () => {
    await session.signIn('ana', 'p');
    let answer!: (tokens: { accessToken: string; expiresInSeconds: number }) => void;
    cognito.refresh.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const pending = session.replacementFor(FIRST);
    await session.signOut();
    answer({ accessToken: SECOND, ...HOUR });
    await expect(pending).rejects.toThrow(SessionEndedError);
    expect(session.getState()).toEqual({ status: 'signed-out', ended: 'by-user' });
  });
});

test('tells its listeners about every change until they leave', async () => {
  const listener = vi.fn();
  const leave = session.subscribe(listener);
  await session.signIn('ana', 'p');
  await session.signOut();
  expect(listener).toHaveBeenCalledTimes(2);
  leave();
  await session.signIn('ana', 'p');
  expect(listener).toHaveBeenCalledTimes(2);
});
