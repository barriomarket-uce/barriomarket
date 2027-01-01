import type { Session } from '../session/session';
import { type Fetch, ForbiddenError, HttpError, send, SessionEndedError } from './errors';

export interface ApiRequest extends Omit<RequestInit, 'headers' | 'body'> {
  headers?: Record<string, string>;
  /** Text, so that the request can be repeated */
  body?: string;
  /** Sent once, whatever the answer: a 401 renews the session, but the request is for the user to repeat */
  once?: boolean;
}

/** The services answer in seconds. */
function retryAfterMs(response: Response): number | undefined {
  const seconds = response.headers.get('Retry-After') ?? '';
  return /^\d{1,4}$/.test(seconds) ? Number(seconds) * 1_000 : undefined;
}

/** The services answer an error with a ProblemDetail; the gateway, with something else. */
async function problemOf(response: Response): Promise<Record<string, unknown> | undefined> {
  if (!response.headers.get('Content-Type')?.startsWith('application/problem+json')) return undefined;
  const problem: unknown = await response.json().catch(() => undefined);
  return typeof problem === 'object' && problem !== null ? (problem as Record<string, unknown>) : undefined;
}

/** The only way to call the API: it adds the access token and deals with 401 and 403. */
export class ApiClient {
  constructor(
    private readonly server: string,
    private readonly session: Pick<Session, 'accessToken' | 'replacementFor' | 'expire'>,
    private readonly fetchFn: Fetch,
  ) {}

  /** path starts with /api/. Any status other than 2xx is an error. */
  async request(path: string, { once = false, ...init }: ApiRequest = {}): Promise<Response> {
    // The token never leaves for another site
    if (!path.startsWith('/api/')) throw new Error(`Not a path of the API: ${path}`);
    const token = await this.session.accessToken();
    let response = await this.sendWith(token, path, init);
    if (response.status === 401 && once) await this.renewAfter(token);
    else if (response.status === 401) {
      response = await this.sendWith(await this.session.replacementFor(token), path, init);
      if (response.status === 401) {
        this.session.expire();
        throw new SessionEndedError('The gateway refuses a renewed token');
      }
    }
    if (response.status === 403) throw new ForbiddenError();
    if (!response.ok) {
      const problem = await problemOf(response);
      throw new HttpError(response.status, retryAfterMs(response), typeof problem?.title === 'string' ? problem.title : undefined, problem);
    }
    return response;
  }

  /** Address of a WebSocket of the same server. The access token never goes there. */
  webSocketUrl(path: string): string {
    return `${this.server.replace(/^http/, 'ws')}${path}`;
  }

  /** Renews a refused token. Only the end of the session is an error: without network, the 401 still tells what happened. */
  private async renewAfter(token: string): Promise<void> {
    await this.session.replacementFor(token).catch((error: unknown) => {
      if (error instanceof SessionEndedError) throw error;
    });
  }

  private sendWith(token: string, path: string, init: Omit<ApiRequest, 'once'>): Promise<Response> {
    return send(this.fetchFn, `${this.server}${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
  }
}
