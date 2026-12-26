/** The request got no answer: no network, or nobody listens at the address. */
export class NetworkError extends Error {
  override name = 'NetworkError';
}

/** The server answered with an error status. */
export class HttpError extends Error {
  override name = 'HttpError';
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** 403: the session is valid, but its role may not do this. */
export class ForbiddenError extends HttpError {
  override name = 'ForbiddenError';
  constructor() {
    super(403);
  }
}

/** There is no session, or it ended while the request was on its way. */
export class SessionEndedError extends Error {
  override name = 'SessionEndedError';
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** fetch that turns "no answer" into NetworkError. An aborted request keeps its own error. */
export async function send(fetchFn: Fetch, url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new NetworkError('No answer', { cause: error });
  }
}
