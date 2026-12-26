import type { Session } from '../session/session';
import { type Fetch, ForbiddenError, HttpError, send, SessionEndedError } from './errors';

export interface ApiRequest extends Omit<RequestInit, 'headers' | 'body'> {
  headers?: Record<string, string>;
  /** Text, so that the request can be repeated */
  body?: string;
}

/** The only way to call the API: it adds the access token and deals with 401 and 403. */
export class ApiClient {
  constructor(
    private readonly server: string,
    private readonly session: Pick<Session, 'accessToken' | 'replacementFor' | 'expire'>,
    private readonly fetchFn: Fetch,
  ) {}

  /** path starts with /api/. Any status other than 2xx is an error. */
  async request(path: string, init: ApiRequest = {}): Promise<Response> {
    // The token never leaves for another site
    if (!path.startsWith('/api/')) throw new Error(`Not a path of the API: ${path}`);
    const token = await this.session.accessToken();
    let response = await this.sendWith(token, path, init);
    if (response.status === 401) {
      response = await this.sendWith(await this.session.replacementFor(token), path, init);
      if (response.status === 401) {
        this.session.expire();
        throw new SessionEndedError('The gateway refuses a renewed token');
      }
    }
    if (response.status === 403) throw new ForbiddenError();
    if (!response.ok) throw new HttpError(response.status);
    return response;
  }

  private sendWith(token: string, path: string, init: ApiRequest): Promise<Response> {
    return send(this.fetchFn, `${this.server}${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
  }
}
