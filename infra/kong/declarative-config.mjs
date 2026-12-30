// Declarative (DB-less) configuration of Kong for the gateways that run without the Ingress Controller:
// scripts/academy/test-kong-gateway.mjs and the web profile of Docker Compose. In the cluster the routes
// come from the Ingress resources of infra/helm/bm-service; declarative-config.test.mjs fails when ROUTES
// differs from infra/helm/values/academy.
import { CONSUMER, PLUGIN_NAMES, pluginConfigs } from './gateway-plugins.mjs';

const { jwt, claims, rateLimit, webRateLimit, stripIdentity, securityHeaders } = PLUGIN_NAMES;

/** Development front ends (Vite and Next.js dev servers). */
export const DEV_ORIGINS = ['http://localhost:5173', 'http://localhost:3000'];

/** Milliseconds to open a connection to a service: ingress.connectTimeoutMs of the chart (ADR-010). */
export const CONNECT_TIMEOUT_MS = 300;

const withToken = { plugins: [jwt, claims, rateLimit, securityHeaders], corsOrigins: DEV_ORIGINS };
const withoutToken = { public: true, plugins: [stripIdentity, rateLimit, securityHeaders], corsOrigins: [] };

/** Every route of the cluster, with the names of its Ingress. No methods: any method. */
export const ROUTES = [
  { service: 'order-command-service', path: '/api/v1/orders', pathType: 'Prefix', methods: [], ...withToken },
  { service: 'order-query-service', path: '/api/v1/orders', pathType: 'Prefix', methods: ['GET'], ...withToken },
  { service: 'auth-tenant-service', path: '/api/v1/tenants', pathType: 'Prefix', methods: [], ...withToken },
  { service: 'auth-tenant-service', path: '/api/v1/config', pathType: 'Exact', methods: ['GET', 'OPTIONS'], ...withoutToken, corsOrigins: DEV_ORIGINS },
  { service: 'tracking-service', path: '/api/v1/tracking', pathType: 'Prefix', methods: ['GET', 'POST', 'OPTIONS'], ...withToken },
  { service: 'tracking-service', path: '/ws/v1/tracking', pathType: 'Exact', methods: ['GET'], ...withoutToken },
  { service: 'catalog-service', path: '/api/v1/stores', pathType: 'Prefix', methods: ['GET', 'OPTIONS'], ...withToken },
  { service: 'catalog-service', path: '/api/v1/products', pathType: 'Prefix', methods: ['GET', 'OPTIONS'], ...withToken },
  { service: 'inventory-service', path: '/api/v1/inventory', pathType: 'Prefix', methods: ['GET', 'PUT', 'OPTIONS'], ...withToken },
  { service: 'payment-service', path: '/api/v1/payments', pathType: 'Prefix', methods: ['GET', 'POST', 'OPTIONS'], ...withToken },
  // An img element does not send the token. The limit of the web: a menu is one file per product
  { service: 'catalog-service', path: '/api/v1/catalog/photos', pathType: 'Prefix', methods: ['GET'], ...withoutToken, plugins: [stripIdentity, webRateLimit, securityHeaders] },
  // Without methods, or it would win over the API routes that list none. Its own limit: a page is many files (ADR-010)
  { service: 'web', path: '/', pathType: 'Prefix', methods: [], ...withoutToken, plugins: [stripIdentity, webRateLimit] },
];

/** Config of the cors plugin of the chart (templates/kongplugin-cors.yaml). */
export function corsConfig(origins, isPublic = false) {
  return {
    origins,
    methods: isPublic ? ['GET', 'OPTIONS'] : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    headers: [...(isPublic ? [] : ['Authorization']), 'Content-Type', 'X-Correlation-Id', ...(isPublic ? [] : ['Idempotency-Key'])],
    exposed_headers: [...(isPublic ? [] : ['Location']), 'X-Correlation-Id'],
    credentials: false,
    max_age: 600,
  };
}

/** Paths of a Kong route as the Ingress Controller translates them: "~" marks a regular expression. */
export function kongPaths(path, pathType) {
  if (pathType === 'Exact') return [`~${path}$`];
  return path === '/' ? ['/'] : [`~${path}$`, `${path}/`];
}

/**
 * @param upstreams     base URL per service name; every service of ROUTES needs one
 * @param issuer        iss of the access tokens
 * @param publicKey     PEM (SPKI) of the key that signs them
 * @param extraServices more Kong services, for what only exists outside the cluster; pluginsOf(names) builds
 *                      the shared plugins of their routes
 */
export function declarativeConfig({ upstreams, issuer, publicKey, apiClientId, adminClientId, extraServices = () => [] }) {
  const configs = pluginConfigs(apiClientId, adminClientId);
  const pluginsOf = (names) => names.map((name) => ({ name: configs[name].plugin, config: configs[name].config }));
  const services = new Map();
  for (const route of ROUTES) {
    if (!upstreams[route.service]) throw new Error(`No upstream for ${route.service}`);
    const service = services.get(route.service) ?? {
      name: route.service,
      url: upstreams[route.service],
      connect_timeout: CONNECT_TIMEOUT_MS,
      routes: [],
    };
    services.set(route.service, service);
    const name = route.public ? `${route.service}-public` : route.service;
    const sameName = service.routes.filter((other) => other.name === name || other.name.startsWith(`${name}-path-`)).length;
    service.routes.push({
      // An Ingress can have several paths, and here each one is a route
      name: sameName === 0 ? name : `${name}-path-${sameName + 1}`,
      paths: kongPaths(route.path, route.pathType),
      ...(route.methods.length > 0 ? { methods: route.methods } : {}),
      strip_path: false,
      // Default of the Ingress Controller, not of Kong
      preserve_host: true,
      plugins: [
        ...pluginsOf(route.plugins),
        ...(route.corsOrigins.length > 0 ? [{ name: 'cors', config: corsConfig(route.corsOrigins, route.public) }] : []),
      ],
    });
  }
  return {
    _format_version: '3.0',
    services: [...services.values(), ...extraServices(pluginsOf)],
    consumers: [
      { username: CONSUMER, jwt_secrets: [{ key: issuer, algorithm: 'RS256', rsa_public_key: publicKey }] },
    ],
  };
}
