import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ChangeNotifier, sign } from './change-notice';
import { catalogServiceLink } from './settings';

const EXAMPLE = JSON.parse(
  readFileSync(join(__dirname, '../../../libs/contracts/http/catalog-change-notice.example.json'), 'utf8'),
) as Record<'key' | 'timestamp' | 'body' | 'signature', string>;
const KEY = 'key-of-the-test-with-more-than-32-characters';

describe('change notice', () => {
  let server: Server;
  let received: { changes: number; signed: boolean; path?: string }[];
  /** Status of each answer, in order; 204 when there are no more. */
  let answers: number[];
  let hold: Promise<void> | undefined;
  const log = { error: vi.fn() };
  const notifier = (delays = [1, 1, 1]) =>
    new ChangeNotifier({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, noticeKey: KEY }, log, delays);

  const read = async (request: IncomingMessage) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    return body;
  };

  beforeEach(async () => {
    received = [];
    answers = [];
    hold = undefined;
    log.error.mockClear();
    server = createServer((request, response) => {
      void read(request).then(async (body) => {
        const timestamp = String(request.headers['x-catalog-timestamp']);
        received.push({
          changes: JSON.parse(body).changes,
          signed: request.headers['x-catalog-signature'] === sign(KEY, timestamp, body),
          path: request.url,
        });
        await hold;
        response.writeHead(answers.shift() ?? 204).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  test('signs as the example of the contract', () => {
    expect(sign(EXAMPLE.key, EXAMPLE.timestamp, EXAMPLE.body)).toBe(EXAMPLE.signature);
  });

  test('the first change leaves at once, and the ones that arrive meanwhile leave together', async () => {
    let release: (() => void) | undefined;
    hold = new Promise((resolve) => (release = resolve));
    const notices = notifier();
    notices.notify();
    await vi.waitFor(() => expect(received).toHaveLength(1));
    for (let i = 0; i < 5; i += 1) notices.notify();
    release?.();
    await notices.idle();
    expect(received).toEqual([
      { changes: 1, signed: true, path: '/internal/catalog/changes' },
      { changes: 5, signed: true, path: '/internal/catalog/changes' },
    ]);
  });

  test('a change right after the end of another is not left waiting', async () => {
    const notices = notifier();
    for (let i = 1; i <= 20; i += 1) {
      notices.notify();
      await notices.idle();
      expect(received).toHaveLength(i);
    }
  });

  test('tries again until it is accepted', async () => {
    answers = [503, 500];
    const notices = notifier();
    notices.notify();
    await notices.idle();
    expect(received).toHaveLength(3);
    expect(log.error).not.toHaveBeenCalled();
  });

  test('gives up after the last attempt, says it once and keeps working', async () => {
    answers = [503, 503, 503, 503];
    const notices = notifier();
    notices.notify();
    await notices.idle();
    expect(received).toHaveLength(4);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error.mock.calls[0][0]).toContain('status 503');
    expect(log.error.mock.calls[0][0]).not.toContain(KEY);
    notices.notify();
    await notices.idle();
    expect(received).toHaveLength(5);
  });
});

test('the link with catalog-service has no defaults', () => {
  const env = { CATALOG_SERVICE_URL: 'http://catalog-service', CATALOG_READ_TOKEN: 'r'.repeat(32), CATALOG_NOTICE_KEY: 'n'.repeat(32) };
  expect(catalogServiceLink(env)).toEqual({ url: 'http://catalog-service', readToken: env.CATALOG_READ_TOKEN, noticeKey: env.CATALOG_NOTICE_KEY });
  for (const name of Object.keys(env)) {
    for (const value of [undefined, '', 'short']) expect(() => catalogServiceLink({ ...env, [name]: value })).toThrow(name);
  }
});
