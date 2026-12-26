// Development stand-in for the Cognito API: InitiateAuth (USER_PASSWORD_AUTH and REFRESH_TOKEN_AUTH) and
// RevokeToken, with the claims and the errors of the real pool (ADR-014). DEVELOPMENT ONLY: it lives in
// deploy/compose, has no image and no Helm values, and auth-tenant-service refuses to point the
// applications to it with the academy profile. The key pair is created on start and never leaves the
// process; only the public key is written, for Kong.
import { createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

// The seed users of bootstrap.sh. The subs are fixed, so the orders of a user survive a restart.
export const USERS = {
  'demo-customer': { sub: '10000000-0000-4000-8000-000000000001', group: 'CUSTOMER' },
  'demo-owner': { sub: '10000000-0000-4000-8000-000000000002', group: 'TENANT_OWNER' },
  'demo-staff': { sub: '10000000-0000-4000-8000-000000000003', group: 'TENANT_STAFF' },
  'demo-courier': { sub: '10000000-0000-4000-8000-000000000004', group: 'COURIER' },
  // Its TOTP is registered: Cognito answers with a challenge and no tokens
  'bm-global-admin': { sub: '10000000-0000-4000-8000-000000000005', group: 'GLOBAL_ADMIN', mfa: true },
};

const TARGET = 'AWSCognitoIdentityProviderService.';
const MAX_BODY = 16 * 1024;

class CognitoError extends Error {
  constructor(type, message) {
    super(message);
    this.type = type;
  }
}

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function createIssuer({ issuer, clientId, tenantId, password, ttlSeconds = 3600 }) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const refreshTokens = new Map();

  function sign(claims, kid) {
    const unsigned = `${b64url({ kid, alg: 'RS256' })}.${b64url(claims)}`;
    return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(privateKey).toString('base64url')}`;
  }

  function tokens({ username, originJti, authTime }) {
    const { sub, group } = USERS[username];
    const now = Math.floor(Date.now() / 1000);
    const common = {
      sub,
      'cognito:groups': [group],
      iss: issuer,
      origin_jti: originJti,
      event_id: randomUUID(),
      auth_time: authTime,
      iat: now,
      exp: now + ttlSeconds,
      jti: randomUUID(),
    };
    return {
      AccessToken: sign(
        { ...common, client_id: clientId, token_use: 'access', scope: 'aws.cognito.signin.user.admin', username, tenant_id: tenantId },
        'dev-access',
      ),
      // Kong refuses it because of token_use
      IdToken: sign({ ...common, aud: clientId, token_use: 'id', 'cognito:username': username, 'custom:tenant_id': tenantId }, 'dev-id'),
      ExpiresIn: ttlSeconds,
      TokenType: 'Bearer',
    };
  }

  function checkClient(id) {
    if (id !== clientId) throw new CognitoError('ResourceNotFoundException', `User pool client ${id} does not exist.`);
  }

  const operations = {
    InitiateAuth({ AuthFlow, ClientId, AuthParameters = {} }) {
      checkClient(ClientId);
      if (AuthFlow === 'USER_PASSWORD_AUTH') {
        const username = String(AuthParameters.USERNAME ?? '').toLowerCase();
        // The same answer for an unknown user (prevent_user_existence_errors of the pool)
        if (!Object.hasOwn(USERS, username) || AuthParameters.PASSWORD !== password) {
          throw new CognitoError('NotAuthorizedException', 'Incorrect username or password.');
        }
        if (USERS[username].mfa) {
          return { ChallengeName: 'SOFTWARE_TOKEN_MFA', ChallengeParameters: { USER_ID_FOR_SRP: username }, Session: randomUUID() };
        }
        const session = { username, originJti: randomUUID(), authTime: Math.floor(Date.now() / 1000) };
        const refreshToken = randomBytes(48).toString('base64url');
        refreshTokens.set(refreshToken, session);
        return { AuthenticationResult: { ...tokens(session), RefreshToken: refreshToken }, ChallengeParameters: {} };
      }
      if (AuthFlow === 'REFRESH_TOKEN_AUTH') {
        const session = refreshTokens.get(AuthParameters.REFRESH_TOKEN);
        if (!session) throw new CognitoError('NotAuthorizedException', 'Invalid Refresh Token');
        if (session.revoked) throw new CognitoError('NotAuthorizedException', 'Refresh Token has been revoked');
        return { AuthenticationResult: tokens(session), ChallengeParameters: {} };
      }
      throw new CognitoError('InvalidParameterException', `Unsupported AuthFlow: ${AuthFlow}`);
    },
    RevokeToken({ ClientId, Token }) {
      checkClient(ClientId);
      const session = refreshTokens.get(Token);
      if (session) session.revoked = true;
      return {};
    },
  };

  async function handle(request, response) {
    const send = (status, body, headers = {}) => {
      response.writeHead(status, {
        'Content-Type': 'application/x-amz-json-1.1',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'x-amzn-RequestId,x-amzn-ErrorType,x-amzn-ErrorMessage',
        ...headers,
      });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (request.method === 'GET' && request.url === '/health') return send(200, { status: 'UP' });
    if (request.method === 'OPTIONS') {
      return send(200, undefined, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type,x-amz-target' });
    }
    try {
      const target = String(request.headers['x-amz-target'] ?? '');
      const name = target.startsWith(TARGET) ? target.slice(TARGET.length) : '';
      if (request.method !== 'POST' || !Object.hasOwn(operations, name)) {
        throw new CognitoError('UnknownOperationException', 'Unknown operation');
      }
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > MAX_BODY) throw new CognitoError('SerializationException', 'Body too large');
      }
      let input;
      try {
        input = JSON.parse(body);
      } catch {
        throw new CognitoError('SerializationException', 'Invalid JSON');
      }
      return send(200, operations[name](input));
    } catch (error) {
      if (!(error instanceof CognitoError)) {
        console.error(error);
        return send(500, { __type: 'InternalErrorException', message: 'Internal error' });
      }
      return send(400, { __type: error.type, message: error.message }, { 'x-amzn-ErrorType': error.type });
    }
  }

  return { server: createServer(handle), publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { TOKEN_ISSUER, API_CLIENT_ID, DEMO_TENANT_ID, DEMO_PASSWORD, TOKEN_TTL_SECONDS, PUBLIC_KEY_FILE } = process.env;
  for (const [name, value] of Object.entries({ TOKEN_ISSUER, API_CLIENT_ID, DEMO_TENANT_ID, DEMO_PASSWORD, PUBLIC_KEY_FILE })) {
    if (!value) throw new Error(`${name} is required`);
  }
  const { server, publicKeyPem } = createIssuer({
    issuer: TOKEN_ISSUER,
    clientId: API_CLIENT_ID,
    tenantId: DEMO_TENANT_ID,
    password: DEMO_PASSWORD,
    ttlSeconds: Number(TOKEN_TTL_SECONDS || 3600),
  });
  writeFileSync(PUBLIC_KEY_FILE, publicKeyPem);
  server.listen(8080, () => console.log('Development token issuer listening on 8080 (never deployed to AWS)'));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
