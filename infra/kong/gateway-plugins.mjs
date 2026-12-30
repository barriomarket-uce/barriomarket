// Shared Kong configuration of the API routes (ADR-010, ADR-014): one source for the
// cluster (KongPlugin/KongConsumer resources applied by scripts/academy/up.sh) and for the
// declarative config of the local kong:3.9 test (scripts/academy/test-kong-gateway.mjs).
//
//   bm-jwt        jwt: RS256 access tokens of the Cognito pool, key = iss, exp verified,
//                 Authorization header only (no query string or cookie).
//   bm-claims     post-function: infra/kong/claims-to-headers.lua (token_use, client_id and
//                 claims -> X-Tenant-Id, X-User-Id, X-User-Groups, X-User-Scope).
//   bm-rate-limit rate-limiting: 100 requests/s per client IP, policy local (per Kong
//                 replica). Above the ~50 RPS that the PROD load test of REQ-08 sends from a
//                 single machine; the k6 smoke burst exceeds it on purpose to get a 429.
//   bm-rate-limit-web rate-limiting: 1000 requests/s per client IP, for "/" and the photos of the catalog. A page
//                 asks for up to 21 files with an empty cache, so 25 people behind one IP who open the web in the same second
//                 need 525. With the limit of the API, a page without its scripts never leaves the splash.
//   bm-strip-identity request-transformer: removes the four identity headers sent by the client. Only
//                 for the public routes (ingress.public of the chart), which have no bm-claims to
//                 replace them.
//   bm-security-headers response-transformer: SECURITY_HEADERS in every response of the API, also the ones
//                 that Kong writes itself. Every route except "/", whose headers come from nginx: the schema
//                 of the chart requires it.
//   bm-cognito    consumer with the jwt credential (Secret bm-cognito-jwt).
//
// CLI (Node 22, no dependencies), output is a Kubernetes List in JSON for kubectl apply:
//   node infra/kong/gateway-plugins.mjs --namespace bm-apps --issuer <iss> --pem <file> \
//     --api-client <id> --admin-client <id>
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export const RATE_LIMIT_PER_SECOND = 100;
export const WEB_RATE_LIMIT_PER_SECOND = 1000;
export const PLUGIN_NAMES = {
  jwt: 'bm-jwt',
  claims: 'bm-claims',
  rateLimit: 'bm-rate-limit',
  webRateLimit: 'bm-rate-limit-web',
  stripIdentity: 'bm-strip-identity',
  securityHeaders: 'bm-security-headers',
};
/** Headers that only the gateway may set (infra/kong/claims-to-headers.lua). */
export const IDENTITY_HEADERS = ['X-Tenant-Id', 'X-User-Id', 'X-User-Groups', 'X-User-Scope'];
/** Headers of every response of the API (ZAP rules 10021 and 90004). */
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
export const CONSUMER = 'bm-cognito';
export const CREDENTIAL_SECRET = 'bm-cognito-jwt';
const CLIENT_ID = /^[A-Za-z0-9]{1,128}$/;

/** Lua of the post-function with the two app client ids in place of the placeholders. */
export function claimsLua(apiClientId, adminClientId) {
  for (const id of [apiClientId, adminClientId]) {
    if (!CLIENT_ID.test(id ?? '')) throw new Error(`Invalid app client id: ${id}`);
  }
  return readFileSync(join(HERE, 'claims-to-headers.lua'), 'utf8')
    .replace('__BM_API_CLIENT_ID__', apiClientId)
    .replace('__BM_ADMIN_CLIENT_ID__', adminClientId);
}

const rateLimiting = (second) => ({ plugin: 'rate-limiting', config: { second, policy: 'local', limit_by: 'ip' } });

/**
 * Each header leaves once and with this value: "replace" acts when the service already sent it, and "add" when
 * it did not. "remove" and "add" would lose it, because "add" looks at the headers from before the removal.
 */
function securityHeaders() {
  const headers = Object.entries(SECURITY_HEADERS).map(([name, value]) => `${name}:${value}`);
  return { plugin: 'response-transformer', config: { replace: { headers }, add: { headers } } };
}

/** Plugin name and config of each shared plugin, keyed by the KongPlugin name. */
export function pluginConfigs(apiClientId, adminClientId) {
  return {
    [PLUGIN_NAMES.jwt]: {
      plugin: 'jwt',
      config: {
        key_claim_name: 'iss',
        claims_to_verify: ['exp'],
        header_names: ['authorization'],
        uri_param_names: [],
        cookie_names: [],
      },
    },
    [PLUGIN_NAMES.claims]: {
      plugin: 'post-function',
      config: { access: [claimsLua(apiClientId, adminClientId)] },
    },
    [PLUGIN_NAMES.rateLimit]: rateLimiting(RATE_LIMIT_PER_SECOND),
    [PLUGIN_NAMES.webRateLimit]: rateLimiting(WEB_RATE_LIMIT_PER_SECOND),
    [PLUGIN_NAMES.stripIdentity]: {
      plugin: 'request-transformer',
      config: { remove: { headers: IDENTITY_HEADERS } },
    },
    [PLUGIN_NAMES.securityHeaders]: securityHeaders(),
  };
}

/** KongPlugins, the jwt credential Secret and the KongConsumer for the Kong Ingress Controller. */
export function kubernetesResources({ namespace, issuer, pem, apiClientId, adminClientId }) {
  if (!/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[\w-]+$/.test(issuer ?? '')) {
    throw new Error(`Invalid issuer: ${issuer}`);
  }
  if (!pem?.includes('BEGIN PUBLIC KEY')) throw new Error('The public key must be a PEM (SPKI) key');
  const plugins = Object.entries(pluginConfigs(apiClientId, adminClientId)).map(([name, { plugin, config }]) => ({
    apiVersion: 'configuration.konghq.com/v1',
    kind: 'KongPlugin',
    metadata: { name, namespace, annotations: { 'kubernetes.io/ingress.class': 'kong' } },
    plugin,
    config,
  }));
  return {
    apiVersion: 'v1',
    kind: 'List',
    items: [
      ...plugins,
      {
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: { name: CREDENTIAL_SECRET, namespace, labels: { 'konghq.com/credential': 'jwt' } },
        type: 'Opaque',
        stringData: { key: issuer, algorithm: 'RS256', rsa_public_key: pem },
      },
      {
        apiVersion: 'configuration.konghq.com/v1',
        kind: 'KongConsumer',
        metadata: { name: CONSUMER, namespace, annotations: { 'kubernetes.io/ingress.class': 'kong' } },
        username: CONSUMER,
        credentials: [CREDENTIAL_SECRET],
      },
    ],
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`Bad argument: ${argv[i]}`);
    args[argv[i].slice(2)] = argv[i + 1];
  }
  return args;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const resources = kubernetesResources({
      namespace: args.namespace ?? 'bm-apps',
      issuer: args.issuer,
      pem: readFileSync(args.pem, 'utf8'),
      apiClientId: args['api-client'],
      adminClientId: args['admin-client'],
    });
    process.stdout.write(`${JSON.stringify(resources, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`[gateway-plugins] ${error.message}\n`);
    process.exit(1);
  }
}
