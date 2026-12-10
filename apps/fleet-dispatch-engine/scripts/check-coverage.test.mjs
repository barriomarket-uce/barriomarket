// Unit tests of check-coverage.mjs (node --test, run by the fleet-dispatch-engine test target).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize } from './check-coverage.mjs';

const FILE = 'github.com/barriomarket/fleet-dispatch-engine/internal/domain/trip.go';

test('counts the statements of covered and uncovered blocks', () => {
  const profile = ['mode: set', `${FILE}:10.2,12.3 2 1`, `${FILE}:14.2,15.3 3 0`, ''].join('\n');
  assert.deepEqual(summarize(profile), { covered: 2, total: 5 });
});

test('counts a block once when several test binaries report it', () => {
  const profile = [
    'mode: atomic',
    `${FILE}:10.2,12.3 2 0`,
    `${FILE}:14.2,15.3 3 0`,
    `${FILE}:10.2,12.3 2 4`,
    `${FILE}:14.2,15.3 3 0`,
  ].join('\r\n');
  assert.deepEqual(summarize(profile), { covered: 2, total: 5 });
});

test('rejects a malformed line', () => {
  assert.throws(() => summarize(`mode: set\n${FILE} 2 1`), /invalid coverprofile line/);
});
