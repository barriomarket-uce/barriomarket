import assert from 'node:assert/strict';
import { createVerify } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createIssuer, USERS } from './token-issuer.mjs';

const ISSUER = 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Test';
const issuer = createIssuer({ issuer: ISSUER, clientId: 'client1', tenantId: 'tenant-1', password: 'right' });
let url;

before(async () => {
  await new Promise((resolve) => issuer.server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${issuer.server.address().port}/`;
});
after(() => issuer.server.close());

async function call(operation, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${operation}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const signIn = (USERNAME, PASSWORD = 'right', ClientId = 'client1') =>
  call('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId, AuthParameters: { USERNAME, PASSWORD } });
const refresh = (REFRESH_TOKEN) =>
  call('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: 'client1', AuthParameters: { REFRESH_TOKEN } });
const claims = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));

test('the access token has the claims of Cognito and a valid signature', async () => {
  const { status, body } = await signIn('Demo-Staff');
  assert.equal(status, 200);
  const token = body.AuthenticationResult.AccessToken;
  const { iat, exp, ...rest } = claims(token);
  assert.equal(exp - iat, body.AuthenticationResult.ExpiresIn);
  assert.equal(rest.iss, ISSUER);
  assert.equal(rest.sub, USERS['demo-staff'].sub);
  assert.deepEqual(rest['cognito:groups'], ['TENANT_STAFF']);
  assert.equal(rest.tenant_id, 'tenant-1');
  assert.equal(rest.token_use, 'access');
  assert.equal(rest.client_id, 'client1');
  const [header, payload, signature] = token.split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(issuer.publicKeyPem, signature, 'base64url'));
  assert.equal(claims(body.AuthenticationResult.IdToken).token_use, 'id');
});

test('a wrong password and an unknown user get the same answer', async () => {
  const wrong = await signIn('demo-customer', 'wrong');
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.__type, 'NotAuthorizedException');
  for (const name of ['nobody', 'constructor']) assert.deepEqual(await signIn(name), wrong);
});

test('the administrator gets the MFA challenge and no tokens', async () => {
  const { status, body } = await signIn('bm-global-admin');
  assert.equal(status, 200);
  assert.equal(body.ChallengeName, 'SOFTWARE_TOKEN_MFA');
  assert.equal(body.AuthenticationResult, undefined);
});

test('a refresh keeps the session and returns no new refresh token', async () => {
  const first = (await signIn('demo-customer')).body.AuthenticationResult;
  const second = (await refresh(first.RefreshToken)).body.AuthenticationResult;
  assert.equal(second.RefreshToken, undefined);
  assert.notEqual(second.AccessToken, first.AccessToken);
  assert.equal(claims(second.AccessToken).origin_jti, claims(first.AccessToken).origin_jti);
});

test('a revoked or unknown refresh token is refused', async () => {
  const { RefreshToken } = (await signIn('demo-customer')).body.AuthenticationResult;
  assert.equal((await call('RevokeToken', { ClientId: 'client1', Token: RefreshToken })).status, 200);
  assert.equal((await refresh(RefreshToken)).body.__type, 'NotAuthorizedException');
  assert.equal((await refresh('made-up')).body.__type, 'NotAuthorizedException');
});

test('other clients and operations are refused, and CORS is open as in Cognito', async () => {
  assert.equal((await signIn('demo-customer', 'right', 'other')).body.__type, 'ResourceNotFoundException');
  assert.equal((await call('SignUp', {})).body.__type, 'UnknownOperationException');
  const preflight = await fetch(url, { method: 'OPTIONS' });
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-headers'), /x-amz-target/);
});
