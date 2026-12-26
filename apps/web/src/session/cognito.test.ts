import { describe, expect, test, vi } from 'vitest';
import { type Fetch, NetworkError } from '../api/errors';
import { ChallengeError, CognitoClient, CognitoError } from './cognito';
import { signInMessage } from './sign-in-message';

const config = { region: 'us-east-1', userPoolId: 'pool', clientId: 'client1', endpoint: 'https://cognito.example/' };
const answer = (body: unknown, status = 200) => vi.fn<Fetch>(async () => Response.json(body, { status }));
const bodyOf = (fetchFn: ReturnType<typeof answer>) => JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body)) as unknown;
const headersOf = (fetchFn: ReturnType<typeof answer>) => new Headers(fetchFn.mock.calls[0]?.[1]?.headers);

describe('requests', () => {
  test('sign in', async () => {
    const fetchFn = answer({ AuthenticationResult: { AccessToken: 'a', RefreshToken: 'r', IdToken: 'i', ExpiresIn: 3600 } });
    const tokens = await new CognitoClient(config, fetchFn).signIn('ana', 'secret');
    expect(tokens).toEqual({ accessToken: 'a', refreshToken: 'r', expiresInSeconds: 3600 });
    expect(fetchFn.mock.calls[0]?.[0]).toBe('https://cognito.example/');
    expect(headersOf(fetchFn).get('x-amz-target')).toBe('AWSCognitoIdentityProviderService.InitiateAuth');
    expect(headersOf(fetchFn).get('content-type')).toBe('application/x-amz-json-1.1');
    expect(bodyOf(fetchFn)).toEqual({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: 'client1',
      AuthParameters: { USERNAME: 'ana', PASSWORD: 'secret' },
    });
  });

  test('refresh', async () => {
    const fetchFn = answer({ AuthenticationResult: { AccessToken: 'b', ExpiresIn: 60 } });
    expect(await new CognitoClient(config, fetchFn).refresh('r')).toEqual({ accessToken: 'b', expiresInSeconds: 60 });
    expect(bodyOf(fetchFn)).toMatchObject({ AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: 'r' } });
  });

  test('revoke', async () => {
    const fetchFn = answer({});
    await new CognitoClient(config, fetchFn).revoke('r');
    expect(headersOf(fetchFn).get('x-amz-target')).toBe('AWSCognitoIdentityProviderService.RevokeToken');
    expect(bodyOf(fetchFn)).toEqual({ ClientId: 'client1', Token: 'r' });
  });
});

const WRONG = 'Usuario o contraseña incorrectos.';
const ATTEMPTS = 'Demasiados intentos. Espera unos minutos y vuelve a intentar.';
const ADMIN = 'Las cuentas de administración no ingresan por esta página.';

describe('text of each answer', () => {
  test.each([
    ['a wrong password', { __type: 'NotAuthorizedException', message: 'Incorrect username or password.' }, WRONG],
    ['an unknown user', { __type: 'UserNotFoundException', message: 'User does not exist.' }, WRONG],
    ['a disabled user', { __type: 'NotAuthorizedException', message: 'User is disabled.' }, WRONG],
    ['the lockout of Cognito', { __type: 'NotAuthorizedException', message: 'Password attempts exceeded' }, ATTEMPTS],
    ['throttling', { __type: 'com.amazonaws.x#TooManyRequestsException', message: 'Rate exceeded' }, ATTEMPTS],
    ['a limit', { __type: 'LimitExceededException', message: '' }, ATTEMPTS],
    ['the Lambda that refuses GLOBAL_ADMIN', { __type: 'UserLambdaValidationException', message: 'x' }, ADMIN],
  ])('%s', async (_, body, text) => {
    const error = await new CognitoClient(config, answer(body, 400)).signIn('ana', 'p').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CognitoError);
    expect(signInMessage(error)).toBe(text);
  });

  test.each([
    ['NEW_PASSWORD_REQUIRED', 'Tu contraseña es temporal. Pide a un administrador que te asigne la definitiva.'],
    ['SOFTWARE_TOKEN_MFA', ADMIN],
    ['CUSTOM_CHALLENGE', 'No pudimos iniciar tu sesión. Vuelve a intentar en un momento.'],
  ])('the challenge %s', async (challenge, text) => {
    const client = new CognitoClient(config, answer({ ChallengeName: challenge, Session: 's' }));
    const error = await client.signIn('ana', 'p').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChallengeError);
    expect(signInMessage(error)).toBe(text);
  });

  test('no network', async () => {
    const offline = vi.fn<Fetch>(async () => Promise.reject(new TypeError('Failed to fetch')));
    const error = await new CognitoClient(config, offline).signIn('ana', 'p').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NetworkError);
    expect(signInMessage(error)).toBe('No hay conexión. Revisa tu internet y vuelve a intentar.');
  });

  test('anything else, also an answer that is not JSON', async () => {
    const html = vi.fn<Fetch>(async () => new Response('<html>', { status: 502 }));
    const error = await new CognitoClient(config, html).signIn('ana', 'p').catch((e: unknown) => e);
    expect(signInMessage(error)).toBe('No pudimos iniciar tu sesión. Vuelve a intentar en un momento.');
  });
});
