import { type Fetch, NetworkError, send } from '../api/errors';
import type { CognitoConfig } from '../config/public-config';

/** Error answer of the Cognito API. type is the exception name, such as NotAuthorizedException. */
export class CognitoError extends Error {
  override name = 'CognitoError';
  constructor(
    readonly type: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Cognito asks for one more step that this app does not have, so there are no tokens. */
export class ChallengeError extends Error {
  override name = 'ChallengeError';
  constructor(readonly challenge: string) {
    super(`Challenge ${challenge}`);
  }
}

export interface Tokens {
  accessToken: string;
  expiresInSeconds: number;
}

interface AuthResponse {
  ChallengeName?: string;
  AuthenticationResult?: { AccessToken?: string; RefreshToken?: string; ExpiresIn?: number };
}

const TIMEOUT_MS = 15_000;

/** The three operations of the Cognito API that the app uses. They need no AWS credentials (ADR-014). */
export class CognitoClient {
  constructor(
    private readonly config: CognitoConfig,
    private readonly fetchFn: Fetch,
  ) {}

  async signIn(username: string, password: string): Promise<Tokens & { refreshToken: string }> {
    const response = await this.initiateAuth('USER_PASSWORD_AUTH', { USERNAME: username, PASSWORD: password });
    const refreshToken = response.AuthenticationResult?.RefreshToken;
    if (response.ChallengeName) throw new ChallengeError(response.ChallengeName);
    if (!refreshToken) throw new CognitoError('InvalidResponse', 'No refresh token', 200);
    return { ...tokensOf(response), refreshToken };
  }

  async refresh(refreshToken: string): Promise<Tokens> {
    return tokensOf(await this.initiateAuth('REFRESH_TOKEN_AUTH', { REFRESH_TOKEN: refreshToken }));
  }

  /** The access tokens already issued stay valid for Kong until they expire. */
  async revoke(refreshToken: string): Promise<void> {
    await this.call('RevokeToken', { ClientId: this.config.clientId, Token: refreshToken });
  }

  private async initiateAuth(flow: string, parameters: Record<string, string>): Promise<AuthResponse> {
    return (await this.call('InitiateAuth', {
      AuthFlow: flow,
      ClientId: this.config.clientId,
      AuthParameters: parameters,
    })) as AuthResponse;
  }

  private async call(operation: string, input: unknown): Promise<unknown> {
    let response: Response;
    let body: Record<string, unknown> | undefined;
    try {
      response = await send(this.fetchFn, this.config.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-amz-json-1.1',
          'X-Amz-Target': `AWSCognitoIdentityProviderService.${operation}`,
        },
        body: JSON.stringify(input),
        // So that a sign out followed by closing the tab still revokes the token
        keepalive: operation === 'RevokeToken',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      body = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined;
    } catch (error) {
      throw error instanceof NetworkError ? error : new NetworkError('No answer', { cause: error });
    }
    if (!response.ok) {
      // "NotAuthorizedException", or with a prefix: "com.amazonaws...#NotAuthorizedException"
      const type = String(body?.['__type'] ?? 'UnknownError').split('#').pop() ?? 'UnknownError';
      throw new CognitoError(type, String(body?.['message'] ?? body?.['Message'] ?? ''), response.status);
    }
    return body ?? {};
  }
}

function tokensOf(response: AuthResponse): Tokens {
  const result = response.AuthenticationResult;
  if (!result?.AccessToken || !result.ExpiresIn) throw new CognitoError('InvalidResponse', 'No access token', 200);
  return { accessToken: result.AccessToken, expiresInSeconds: result.ExpiresIn };
}
