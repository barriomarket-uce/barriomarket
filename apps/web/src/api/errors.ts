/** The request got no answer: no network, or nobody listens at the address. */
export class NetworkError extends Error {
  override name = 'NetworkError';
}

/** The server did not answer in time. The network works, so the user must not be told to check it. */
export class TimeoutError extends NetworkError {
  override name = 'TimeoutError';
}

/** The server answered with an error status. */
export class HttpError extends Error {
  override name = 'HttpError';
  constructor(
    readonly status: number,
    /** Retry-After, when the server says how long to wait */
    readonly retryAfterMs?: number,
    /** Title of the ProblemDetail, which tells apart two errors with the same status */
    readonly title?: string,
    /** The whole ProblemDetail */
    readonly problem?: Readonly<Record<string, unknown>>,
  ) {
    super(`HTTP ${status}`);
  }

  /** Stable name of the error. Only the services give it, never the gateway. */
  get code(): string | undefined {
    return typeof this.problem?.code === 'string' ? this.problem.code : undefined;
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

/** fetch that turns "no answer" into NetworkError, or TimeoutError when its AbortSignal.timeout ended. An aborted request keeps its own error. */
export async function send(fetchFn: Fetch, url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new TimeoutError('No answer in time', { cause: error });
    if (init?.signal?.aborted) throw error;
    throw new NetworkError('No answer', { cause: error });
  }
}
