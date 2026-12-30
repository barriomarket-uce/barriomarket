// Development stand-in for the Cognito API: InitiateAuth (USER_PASSWORD_AUTH and REFRESH_TOKEN_AUTH) and
// RevokeToken, with the claims and the errors of the real pool (ADR-014). DEVELOPMENT ONLY: it lives in
// deploy/compose, has no image and no Helm values, and auth-tenant-service refuses to point the
// applications to it with the academy profile. The key pair is created on start and never leaves the
// process; only the public key is written, for Kong.
import { createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

// The seed users of bootstrap.sh, plus demo-customer-2, who exists only here: the tests need two customers.
// The subs are fixed, so the orders of a user survive a restart. store is the slug of the catalogue whose
// tenant they work for; a customer and the administrator have none (BM-57).
export const USERS = {
  'demo-customer': { sub: '10000000-0000-4000-8000-000000000001', group: 'CUSTOMER' },
  'demo-owner': { sub: '10000000-0000-4000-8000-000000000002', group: 'TENANT_OWNER', store: 'la-espiga' },
  'demo-staff': { sub: '10000000-0000-4000-8000-000000000003', group: 'TENANT_STAFF', store: 'la-espiga' },
  'demo-courier': { sub: '10000000-0000-4000-8000-000000000004', group: 'COURIER', store: 'la-espiga' },
  // Its TOTP is registered: Cognito answers with a challenge and no tokens
  'bm-global-admin': { sub: '10000000-0000-4000-8000-000000000005', group: 'GLOBAL_ADMIN', mfa: true },
  'demo-owner-vecino': { sub: '10000000-0000-4000-8000-000000000006', group: 'TENANT_OWNER', store: 'el-vecino' },
  'demo-owner-cuchara': { sub: '10000000-0000-4000-8000-000000000007', group: 'TENANT_OWNER', store: 'la-cuchara' },
  'demo-customer-2': { sub: '10000000-0000-4000-8000-000000000008', group: 'CUSTOMER' },
};

/** Tenant of each store of the seed of the catalogue. The one without an id is the demo tenant (La Espiga). */
export function tenantsOf(stores, demoTenantId) {
  return Object.fromEntries(stores.map(({ slug, tenantId }) => [slug, tenantId ?? demoTenantId]));
}

/** An owner and a member of the staff of each test store: owner-<slug> and staff-<slug>. */
export function usersOfTestStores(stores) {
  return Object.fromEntries(
    stores.flatMap(({ slug }, index) => [
      [`owner-${slug}`, { sub: testSub(index * 2 + 1), group: 'TENANT_OWNER', store: slug }],
      [`staff-${slug}`, { sub: testSub(index * 2 + 2), group: 'TENANT_STAFF', store: slug }],
    ]),
  );
}

const testSub = (number) => `20000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

const TARGET = 'AWSCognitoIdentityProviderService.';
const MAX_BODY = 16 * 1024;

class CognitoError extends Error {
  constructor(type, message) {
    super(message);
    this.type = type;
  }
}

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function createIssuer({ issuer, clientId, tenants, password, ttlSeconds = 3600, users = USERS }) {
  for (const [name, { store }] of Object.entries(users)) {
    if (store && !tenants[store]) throw new Error(`No tenant for ${name}: the store ${store} is not in the catalogue`);
  }
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const refreshTokens = new Map();

  function sign(claims, kid) {
    const unsigned = `${b64url({ kid, alg: 'RS256' })}.${b64url(claims)}`;
    return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(privateKey).toString('base64url')}`;
  }

  function tokens({ username, originJti, authTime }) {
    const { sub, group, store } = users[username];
    // Like the pre-token-generation Lambda: without a tenant there is no claim
    const tenant = (claim) => (store ? { [claim]: tenants[store] } : {});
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
        { ...common, client_id: clientId, token_use: 'access', scope: 'aws.cognito.signin.user.admin', username, ...tenant('tenant_id') },
        'dev-access',
      ),
      // Kong refuses it because of token_use
      IdToken: sign({ ...common, aud: clientId, token_use: 'id', 'cognito:username': username, ...tenant('custom:tenant_id') }, 'dev-id'),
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
        if (!Object.hasOwn(users, username) || AuthParameters.PASSWORD !== password) {
          throw new CognitoError('NotAuthorizedException', 'Incorrect username or password.');
        }
        if (users[username].mfa) {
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
  const { TOKEN_ISSUER, API_CLIENT_ID, DEMO_TENANT_ID, DEMO_PASSWORD, TOKEN_TTL_SECONDS, PUBLIC_KEY_FILE, STORES_FILE, TEST_STORES_FILE } =
    process.env;
  for (const [name, value] of Object.entries({ TOKEN_ISSUER, API_CLIENT_ID, DEMO_TENANT_ID, DEMO_PASSWORD, PUBLIC_KEY_FILE, STORES_FILE })) {
    if (!value) throw new Error(`${name} is required`);
  }
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  // Only docker-compose.e2e.yml sets it
  const testStores = TEST_STORES_FILE ? read(TEST_STORES_FILE) : [];
  const { server, publicKeyPem } = createIssuer({
    issuer: TOKEN_ISSUER,
    clientId: API_CLIENT_ID,
    tenants: tenantsOf([...read(STORES_FILE), ...testStores], DEMO_TENANT_ID),
    users: { ...USERS, ...usersOfTestStores(testStores) },
    password: DEMO_PASSWORD,
    ttlSeconds: Number(TOKEN_TTL_SECONDS || 3600),
  });
  writeFileSync(PUBLIC_KEY_FILE, publicKeyPem);
  server.listen(8080, () => console.log('Development token issuer listening on 8080 (never deployed to AWS)'));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
