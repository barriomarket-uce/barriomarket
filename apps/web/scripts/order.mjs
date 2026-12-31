// Moves an order of the local stack: the customer pays it, and its store does the rest. For the tests, and to skip the
// screens. DEVELOPMENT ONLY: it signs in as demo-customer or demo-owner with the issuer of Docker Compose, pays with
// a test card, and refuses any address that is not this computer.
//   node apps/web/scripts/order.mjs <pay|accept|ready|reject> <order id> [reason]
import { pathToFileURL } from 'node:url';

const STEPS = { accept: 'acceptance', ready: 'ready', reject: 'rejection' };
/** Approved. The others are in apps/payment-service/README.md */
const TEST_CARD = { number: '4242424242424242', cvc: '123', expiry: '12/40' };
/** The order reaches payment-service, and its payment comes back, with events */
const EVENTS_MS = 30_000;
const PAUSE_MS = 250;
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

async function call(url, init, { accept404 = false } = {}) {
  // A redirect could lead to another computer
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (accept404 && response.status === 404) return undefined;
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

const needOrderId = (orderId) => {
  if (!UUID.test(orderId ?? '')) throw new Error('The order id must be a complete UUID, as in the address of the order');
};

/** Repeats it until it gives something. */
async function until(attempt, message) {
  const end = Date.now() + EVENTS_MS;
  for (;;) {
    const result = await attempt();
    if (result !== undefined) return result;
    if (Date.now() >= end) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
}

/** The customer pays. It ends when the store can accept the order. */
export async function payOrder(server, token, orderId) {
  needOrderId(orderId);
  const headers = { Authorization: `Bearer ${token}` };
  await until(
    () =>
      call(
        localUrl('/api/v1/payments', server),
        { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId, card: TEST_CARD }) },
        { accept404: true },
      ),
    'payment-service does not know the order. Is it of this customer?',
  );
  const status = await until(async () => {
    const response = await call(localUrl(`/api/v1/orders/${orderId}`, server), { headers }, { accept404: true });
    const order = await response?.json();
    return order === undefined || order.status === 'CREATED' ? undefined : order.status;
  }, 'It was charged, but the order is not paid yet');
  if (status === 'CANCELLED') throw new Error('The order was cancelled, so the payment is given back');
}

export async function moveOrder(server, token, step, orderId, reason) {
  if (!Object.hasOwn(STEPS, step)) throw new Error(`Unknown step ${step}: use ${Object.keys(STEPS).join(', ')}`);
  needOrderId(orderId);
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
    if (step === 'pay') await payOrder(server, await signIn(server, 'demo-customer'), orderId);
    else await moveOrder(server, await signIn(server, 'demo-owner'), step, orderId, reason.join(' '));
    console.log(`${step}: done`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
