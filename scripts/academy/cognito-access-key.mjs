// Prints, as a PEM (SPKI) public key, the key of the Cognito user pool that signs ACCESS tokens
// (ADR-014). Kong OSS validates RS256 tokens against that fixed key; the ID-token key of the
// same JWKS is never exported, so an ID token presented to Kong fails the signature check.
//
// It signs in a seed user through the bm-api client (USER_PASSWORD_AUTH), reads the kid of the
// access token header, looks that kid up in <issuer>/.well-known/jwks.json and converts it.
// Node 22, no dependencies. Credentials come from the environment and are never printed.
//
//   COGNITO_REGION=us-east-1 COGNITO_ISSUER=https://cognito-idp.us-east-1.amazonaws.com/<pool> \
//   COGNITO_CLIENT_ID=<bm-api id> COGNITO_USERNAME=demo-customer COGNITO_PASSWORD=... \
//   node scripts/academy/cognito-access-key.mjs > access-key.pem
import { createPublicKey } from 'node:crypto';

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function decodeSegment(token, index) {
  const segment = token.split('.')[index];
  if (!segment) throw new Error('Malformed JWT');
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

async function signIn({ region, clientId, username, password }) {
  const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: clientId,
      AuthParameters: { USERNAME: username, PASSWORD: password },
    }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`InitiateAuth failed: ${body.__type ?? response.status} ${body.message ?? ''}`);
  const token = body.AuthenticationResult?.AccessToken;
  if (!token) throw new Error(`InitiateAuth returned a challenge (${body.ChallengeName}) instead of tokens`);
  return token;
}

async function main() {
  const region = process.env.COGNITO_REGION ?? 'us-east-1';
  const issuer = required('COGNITO_ISSUER').replace(/\/+$/, '');
  const accessToken = await signIn({
    region,
    clientId: required('COGNITO_CLIENT_ID'),
    username: required('COGNITO_USERNAME'),
    password: required('COGNITO_PASSWORD'),
  });

  const header = decodeSegment(accessToken, 0);
  const claims = decodeSegment(accessToken, 1);
  if (claims.token_use !== 'access') throw new Error(`Expected an access token, got token_use=${claims.token_use}`);
  if (claims.iss !== issuer) throw new Error(`Token issuer ${claims.iss} does not match ${issuer}`);
  if (header.alg !== 'RS256' || !header.kid) throw new Error(`Unexpected token header ${JSON.stringify(header)}`);

  const jwksResponse = await fetch(`${issuer}/.well-known/jwks.json`);
  if (!jwksResponse.ok) throw new Error(`JWKS request failed with ${jwksResponse.status}`);
  const { keys } = await jwksResponse.json();
  const jwk = (keys ?? []).find((key) => key.kid === header.kid);
  if (!jwk) throw new Error(`kid ${header.kid} of the access token is not in the JWKS`);
  if (jwk.kty !== 'RSA') throw new Error(`Unexpected key type ${jwk.kty}`);

  const pem = createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: 'jwk' }).export({
    type: 'spki',
    format: 'pem',
  });
  process.stderr.write(`[cognito-access-key] access-token key kid=${header.kid} (${keys.length} keys in the JWKS)\n`);
  process.stdout.write(pem);
}

main().catch((error) => {
  process.stderr.write(`[cognito-access-key] ${error.message}\n`);
  process.exit(1);
});
