// Moves an order of the local stack as its store would do. For the tests, and to skip the screens of the store.
// DEVELOPMENT ONLY: it signs in as demo-owner with the issuer of Docker Compose, and refuses any address
// that is not this computer.
//   node apps/web/scripts/order.mjs <pay|accept|ready|reject> <order id> [reason]
import { pathToFileURL } from 'node:url';

const STEPS = { pay: 'payment-confirmation', accept: 'acceptance', ready: 'ready', reject: 'rejection' };
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TIMEOUT_MS = 10_000;

/** The address, if it is of this computer. The password and the token go nowhere else. */
export function localUrl(value, base) {
  const url = new URL(value, base);
  if (!/^https?:$/.test(url.protocol) || !LOCAL.includes(url.hostname) || url.username) {
    throw new Error(`Only for the local stack, not for ${url.origin}`);
  }
  return url;
}

async function call(url, init) {
  // A redirect could lead to another computer
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url.pathname} answered ${response.status} ${await response.text()}`);
  return response;
}

/** Access token of a demonstration user, asked for as the web does it. */
export async function signIn(server, username, password = process.env.DEMO_PASSWORD ?? 'barrio-local-1') {
  const { cognito } = await (await call(localUrl('/api/v1/config', server))).json();
  const response = await call(localUrl(cognito.endpoint, server), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: cognito.clientId,
      AuthParameters: { USERNAME: username, PASSWORD: password },
    }),
  });
  return (await response.json()).AuthenticationResult.AccessToken;
}

export async function moveOrder(server, token, step, orderId, reason) {
  if (!Object.hasOwn(STEPS, step)) throw new Error(`Unknown step ${step}: use ${Object.keys(STEPS).join(', ')}`);
  if (!UUID.test(orderId ?? '')) throw new Error('The order id must be a complete UUID, as in the address of the order');
  await call(localUrl(`/api/v1/orders/${orderId}/${STEPS[step]}`, server), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(step === 'reject' && { 'Content-Type': 'application/json' }) },
    ...(step === 'reject' && { body: JSON.stringify({ reason: reason || 'Se nos acabó el pan' }) }),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [step, orderId, ...reason] = process.argv.slice(2);
  const server = process.env.WEB_URL ?? 'http://localhost:8088';
  try {
    await moveOrder(server, await signIn(server, 'demo-owner'), step, orderId, reason.join(' '));
    console.log(`${step}: done`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
