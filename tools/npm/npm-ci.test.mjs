import assert from 'node:assert/strict';
import { test } from 'node:test';
import { install, networkCode } from './npm-ci.mjs';

const CUT = { code: 1, stderr: 'npm error code ECONNRESET\nnpm error network aborted\n' };
const DONE = { code: 0, stderr: 'npm warn deprecated glob@7.2.3\n' };

/** Gives these results in order, and counts the attempts. */
function npm(...results) {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    return results[calls.length - 1];
  };
  return { calls, options: { run, pauseMs: 0 } };
}

test('starts again after a cut download, with the same arguments', async () => {
  const { calls, options } = npm(CUT, DONE);
  assert.equal(await install(['--ignore-scripts'], options), 0);
  assert.deepEqual(calls, [['--ignore-scripts'], ['--ignore-scripts']]);
});

test('gives up after three attempts, with the error of npm', async () => {
  const { calls, options } = npm(CUT, CUT, CUT, DONE);
  assert.equal(await install([], options), 1);
  assert.equal(calls.length, 3);
});

test('does not repeat any other error', async () => {
  const others = [
    'npm error code EUSAGE\nnpm error `npm ci` can only install packages when your package.json and package-lock.json are in sync.',
    'npm error code E404\nnpm error 404 Not Found',
    'npm error code EINTEGRITY\nnpm error sha512 integrity checksum failed',
    // An install script that prints the code of the network and fails for its own reasons
    'npm error code 1\nnpm error command failed\nnpm error Error: read ECONNRESET',
    '',
  ];
  for (const stderr of others) {
    const { calls, options } = npm({ code: 1, stderr }, DONE);
    assert.equal(await install([], options), 1, stderr);
    assert.equal(calls.length, 1, stderr);
  }
});

test('reads the code of npm 9 and of npm 10', () => {
  assert.equal(networkCode('npm ERR! code ETIMEDOUT\r\n'), 'ETIMEDOUT');
  assert.equal(networkCode('npm error code ECONNRESET\n'), 'ECONNRESET');
  assert.equal(networkCode('npm warn code ECONNRESET\n'), undefined);
});
