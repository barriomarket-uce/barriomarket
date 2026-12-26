import { NetworkError, SessionEndedError } from '../api/errors';
import { type SessionUser, userOf } from './claims';
import { type CognitoClient, CognitoError, type Tokens } from './cognito';

const REFRESH_TOKEN_KEY = 'bm.refresh-token';
/** The access token is renewed this long before it expires. */
const RENEW_BEFORE_MS = 60_000;

export type SessionState =
  | { status: 'signed-in'; user: SessionUser }
  /** ended tells the sign-in screen why, if there was a session in this page */
  | { status: 'signed-out'; ended?: 'by-user' | 'expired' };

type Cognito = Pick<CognitoClient, 'signIn' | 'refresh' | 'revoke'>;

/**
 * Session of the user. The access token lives only in memory; the refresh token, in sessionStorage, so it
 * ends with the tab. Every method that needs a new access token shares one renewal.
 */
export class Session {
  private state: SessionState = { status: 'signed-out' };
  private access: { token: string; renewAt: number } | undefined;
  private renewal: Promise<string> | undefined;
  private readonly listeners = new Set<() => void>();

  /** now is monotonic: a wrong clock in the device does not change when the token is renewed. */
  constructor(
    private readonly cognito: Cognito,
    private readonly storage: Storage,
    private readonly now: () => number = () => performance.now(),
  ) {}

  readonly getState = (): SessionState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Continues the session of the tab after a reload. Without network it fails and the session is kept. */
  async restore(): Promise<void> {
    if (this.state.status === 'signed-in' || !this.storage.getItem(REFRESH_TOKEN_KEY)) return;
    await this.renew().catch((error: unknown) => {
      if (!(error instanceof SessionEndedError)) throw error;
    });
  }

  /** The password goes to Cognito and nowhere else. */
  async signIn(username: string, password: string): Promise<SessionUser> {
    const { refreshToken, ...tokens } = await this.cognito.signIn(username, password);
    this.renewal = undefined;
    this.storage.setItem(REFRESH_TOKEN_KEY, refreshToken);
    return this.accept(tokens);
  }

  /** Token for a request, renewed when it is about to expire. */
  async accessToken(): Promise<string> {
    if (this.access && this.now() < this.access.renewAt) return this.access.token;
    return this.renew();
  }

  /** Token to repeat a request that got 401 with rejected. Another request may have renewed it already. */
  async replacementFor(rejected: string): Promise<string> {
    if (this.access && this.access.token !== rejected) return this.access.token;
    return this.renew();
  }

  /** The gateway refuses even a new token, or Cognito refuses to renew it. */
  expire(): void {
    if (this.state.status === 'signed-in' || this.storage.getItem(REFRESH_TOKEN_KEY)) this.end('expired');
  }

  /** Ends the session here even if Cognito does not answer. */
  async signOut(): Promise<void> {
    const refreshToken = this.storage.getItem(REFRESH_TOKEN_KEY);
    this.end('by-user');
    if (refreshToken) await this.cognito.revoke(refreshToken).catch(() => undefined);
  }

  private renew(): Promise<string> {
    if (this.renewal) return this.renewal;
    const renewal: Promise<string> = this.refresh(() => this.renewal === renewal).finally(() => {
      if (this.renewal === renewal) this.renewal = undefined;
    });
    this.renewal = renewal;
    return renewal;
  }

  /** isCurrent is false when the user signed out, or in again, while Cognito was answering. */
  private async refresh(isCurrent: () => boolean): Promise<string> {
    const refreshToken = this.storage.getItem(REFRESH_TOKEN_KEY);
    if (!refreshToken) throw new SessionEndedError('No session');
    try {
      const tokens = await this.cognito.refresh(refreshToken);
      if (!isCurrent()) throw new SessionEndedError('The session changed');
      this.accept(tokens);
      return tokens.accessToken;
    } catch (error) {
      if (error instanceof SessionEndedError || isTemporary(error)) throw error;
      if (isCurrent()) this.end('expired');
      throw new SessionEndedError('The session cannot be renewed', { cause: error });
    }
  }

  private accept({ accessToken, expiresInSeconds }: Tokens): SessionUser {
    const user = userOf(accessToken);
    // At least half of its life, for a token shorter than the margin
    const lifeMs = expiresInSeconds * 1000;
    this.access = { token: accessToken, renewAt: this.now() + Math.max(lifeMs - RENEW_BEFORE_MS, lifeMs / 2) };
    this.change({ status: 'signed-in', user });
    return user;
  }

  private end(ended: 'by-user' | 'expired'): void {
    this.access = undefined;
    this.renewal = undefined;
    this.storage.removeItem(REFRESH_TOKEN_KEY);
    this.change({ status: 'signed-out', ended });
  }

  private change(state: SessionState): void {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
}

/** The refresh token may still be good: the session is kept. */
function isTemporary(error: unknown): boolean {
  return (
    error instanceof NetworkError ||
    (error instanceof CognitoError &&
      (error.status >= 500 || ['TooManyRequestsException', 'LimitExceededException'].includes(error.type)))
  );
}
