// Seed users and orders of the demo tenant through Kong, for the scripts that run against a cluster.
import type { ProjectedOrder } from '../load/prod-observation.js';

const PAGE_SIZE = 100;

export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Address of Cognito, or the one of the token issuer of deploy/compose behind a local Kong. */
export function cognitoEndpoint(): string {
  return process.env['COGNITO_ENDPOINT'] || `https://cognito-idp.${process.env['COGNITO_REGION'] ?? 'us-east-1'}.amazonaws.com/`;
}

/** Access token of a seed user (Cognito InitiateAuth, USER_PASSWORD_AUTH on the bm-api client). */
export async function signIn(username: string, password: string): Promise<string> {
  const response = await fetch(cognitoEndpoint(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: required('COGNITO_CLIENT_ID'),
      AuthParameters: { USERNAME: username, PASSWORD: password },
    }),
  });
  if (!response.ok) throw new Error(`InitiateAuth for ${username} returned ${response.status}`);
  const body = (await response.json()) as { AuthenticationResult?: { AccessToken?: string } };
  const token = body.AuthenticationResult?.AccessToken;
  if (!token) throw new Error(`InitiateAuth for ${username} returned a challenge`);
  return token;
}

/** Every order of the tenant created at or after from, page by page (keyset cursor). */
export async function listOrdersSince<T = ProjectedOrder>(baseUrl: string, token: string, from: string): Promise<T[]> {
  const orders: T[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ from, limit: String(PAGE_SIZE) });
    if (cursor) query.set('cursor', cursor);
    const response = await fetch(`${baseUrl}/api/v1/orders?${query.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`GET /api/v1/orders returned ${response.status}`);
    const page = (await response.json()) as { items: T[]; nextCursor?: string | null };
    orders.push(...page.items);
    cursor = page.nextCursor ?? null;
  } while (cursor);
  return orders;
}
