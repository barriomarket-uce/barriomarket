// Time that Kong adds to a request (REQ-14), read from X-Kong-Proxy-Latency. ADR-010 says what the
// header includes. No k6 imports: node runs the unit test.

/** k6 writes the names of the headers in canonical form. */
export const PROXY_LATENCY_HEADER = 'X-Kong-Proxy-Latency';

/**
 * Milliseconds of X-Kong-Proxy-Latency, or undefined when the response does not have it. Kong only adds
 * it to what it proxies, so a 401 or a 429 of its own has none, and it must never count as 0 ms.
 */
export function proxyLatencyMs(response) {
  const value = response.headers[PROXY_LATENCY_HEADER];
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined;
}

/** A 2xx always comes from a service: without the header, the measure is incomplete. */
export function isUnmeasured(response) {
  return response.status >= 200 && response.status < 300 && proxyLatencyMs(response) === undefined;
}
