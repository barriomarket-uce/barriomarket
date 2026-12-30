import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { isSigned } from './signature.js';

const { key, timestamp, body, signature } = JSON.parse(
  readFileSync(new URL('../../../../../libs/contracts/http/catalog-change-notice.example.json', import.meta.url), 'utf8'),
) as Record<string, string>;
const now = (seconds = 0) => new Date((Number(timestamp) + seconds) * 1000);

test('accepts the example of the contract, up to 5 minutes away', () => {
  for (const seconds of [0, 299, 300, -300]) expect(isSigned(key, body, timestamp, signature, now(seconds))).toBe(true);
  for (const seconds of [301, -301]) expect(isSigned(key, body, timestamp, signature, now(seconds))).toBe(false);
});

test('refuses anything else', () => {
  expect(isSigned(`${key}x`, body, timestamp, signature, now())).toBe(false);
  expect(isSigned(key, `${body} `, timestamp, signature, now())).toBe(false);
  // The time is part of the signature
  expect(isSigned(key, body, String(Number(timestamp) + 1), signature, now())).toBe(false);
  for (const wrong of [undefined, '', 'sha256=', signature.slice(0, -1), `${signature}0`, signature.toUpperCase(), ['a']]) {
    expect(isSigned(key, body, timestamp, wrong, now())).toBe(false);
  }
  for (const wrong of [undefined, '', 'now', `${timestamp}.0`, `-${timestamp}`, '9'.repeat(400)]) {
    expect(isSigned(key, body, wrong, signature, now())).toBe(false);
  }
});
