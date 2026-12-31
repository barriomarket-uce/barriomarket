// What the scripts of the academy environments share (smoke.js, prod-load.js and hpa-load.js): the sign-in
// and the orders of the demo tenant.
import http from 'k6/http';
import { fail, sleep } from 'k6';
import encoding from 'k6/encoding';

// Same dispatch area as courier-sim (single source: apps/e2e-tests/dispatch-area.json)
const AREA = JSON.parse(open('../../../apps/e2e-tests/dispatch-area.json'));
const EARTH_KM_PER_DEGREE = 111.32;
// Another address only for a local gateway, where the token issuer of deploy/compose plays Cognito
const COGNITO_ENDPOINT = __ENV.COGNITO_ENDPOINT || `https://cognito-idp.${__ENV.COGNITO_REGION || 'us-east-1'}.amazonaws.com/`;

export function env(name) {
  const value = __ENV[name];
  if (!value) fail(`${name} is not set`);
  return value;
}

/** Access and ID token of a seed user. The credentials come from the environment and are never printed. */
export function signIn(usernameVar, passwordVar) {
  const response = http.post(
    COGNITO_ENDPOINT,
    JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: env('COGNITO_CLIENT_ID'),
      AuthParameters: { USERNAME: env(usernameVar), PASSWORD: env(passwordVar) },
    }),
    {
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
      },
      tags: { name: 'cognito-initiate-auth', phase: 'setup' },
    },
  );
  if (response.status !== 200) fail(`InitiateAuth for ${__ENV[usernameVar]} returned ${response.status}`);
  const result = response.json('AuthenticationResult');
  if (!result) fail(`InitiateAuth for ${__ENV[usernameVar]} returned a challenge`);
  return { access: result.AccessToken, id: result.IdToken };
}

export function claims(token) {
  return JSON.parse(encoding.b64decode(token.split('.')[1], 'rawurl', 's'));
}

/** Tenant of a merchant. A customer has none: the order says in which store they buy (BM-57). */
export function tenantOf(token) {
  const tenantId = claims(token).tenant_id;
  if (!tenantId) fail('The token has no tenant_id: it is not the one of a merchant');
  return tenantId;
}

export function headers(token, json) {
  const result = { Authorization: `Bearer ${token}` };
  if (json) result['Content-Type'] = 'application/json';
  return result;
}

/** The headers of POST /api/v1/orders. Each call is another order. */
export function newOrderHeaders(token) {
  return { ...headers(token, true), 'Idempotency-Key': crypto.randomUUID() };
}

/**
 * Waits for the catalog, which gives the price of every order: Strapi loads the stores on its first start. Without
 * catalog-service it does not wait: the script cannot go on. These requests have the tag phase:setup.
 */
export function waitForCatalog(baseUrl, token, tenantId) {
  const waitSeconds = Number(__ENV.CATALOG_WAIT_S || 120);
  let response;
  for (let waited = 0; waited <= waitSeconds; waited += 2) {
    response = http.get(`${baseUrl}/api/v1/stores`, {
      headers: headers(token, false),
      tags: { name: 'wait-catalog', phase: 'setup' },
      responseCallback: http.expectedStatuses(200, 503),
    });
    if (response.status === 404) {
      fail('GET /api/v1/stores returned 404: catalog-service is not deployed, and without it no order can be created. Deploy catalog-cms and catalog-service');
    }
    if (response.status === 200 && response.json('items').some((store) => store.tenantId === tenantId)) return;
    sleep(2);
  }
  fail(
    response.status === 200
      ? `The catalog has no store of the demo tenant ${tenantId}: check DEMO_TENANT_ID of catalog-cms`
      : `The catalog is not ready after ${waitSeconds} s: GET /api/v1/stores returned ${response.status}. Check catalog-service and catalog-cms`,
  );
}

/** Uniform random point within radiusKm of the center (same placement as courier-sim). */
function randomPoint() {
  const distanceKm = AREA.radiusKm * Math.sqrt(Math.random());
  const bearing = 2 * Math.PI * Math.random();
  return {
    lat: AREA.centerLat + (distanceKm * Math.cos(bearing)) / EARTH_KM_PER_DEGREE,
    lon:
      AREA.centerLon +
      (distanceKm * Math.sin(bearing)) / (EARTH_KM_PER_DEGREE * Math.cos((AREA.centerLat * Math.PI) / 180)),
  };
}

/** An order in La Espiga, the store of the demo tenant, which never closes. */
export function orderBody(tenantId, reference, sku = 'SKU-PAN-YUCA') {
  const dropOff = randomPoint();
  return JSON.stringify({
    tenantId,
    lines: [{ productId: sku, quantity: 2 }],
    deliveryAddress: { street: 'Av. Amazonas N24-03', reference, lat: dropOff.lat, lon: dropOff.lon },
  });
}

export function metricValue(data, metric, stat) {
  const entry = data.metrics[metric];
  return entry && entry.values[stat] !== undefined ? entry.values[stat] : 0;
}

export function thresholdsPassed(data) {
  return Object.values(data.metrics).every(
    (metric) => !metric.thresholds || Object.values(metric.thresholds).every((threshold) => threshold.ok),
  );
}
