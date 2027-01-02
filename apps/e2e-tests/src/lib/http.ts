import { randomUUID } from 'node:crypto';

export interface ApiResponse<T = unknown> {
  status: number;
  contentType: string;
  body: T | undefined;
}

/** RFC 9457 problem details returned by the services. */
export interface ProblemDetail {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  instance?: string;
  /** What a client decides by (order-command-service) */
  code?: string;
}

/**
 * Sends a JSON request with the given headers plus a fresh X-Correlation-Id (native fetch) and
 * parses a JSON or problem+json response.
 */
export async function sendJson<T>(
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  signal?: AbortSignal,
): Promise<ApiResponse<T>> {
  const allHeaders: Record<string, string> = { ...headers, 'X-Correlation-Id': randomUUID() };
  if (body !== undefined) allHeaders['Content-Type'] = 'application/json';
  const response = await fetch(url, {
    method,
    headers: allHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const contentType = response.headers.get('content-type') ?? '';
  const text = await response.text();
  const parsed = text !== '' && contentType.includes('json') ? (JSON.parse(text) as T) : undefined;
  return { status: response.status, contentType, body: parsed };
}
