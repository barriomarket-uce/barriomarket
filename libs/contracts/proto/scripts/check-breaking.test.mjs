import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { checkBreaking } from './check-breaking.mjs';

const MODULE = fileURLToPath(new URL('..', import.meta.url));
const PROTO = 'libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto';

let root;
let original;

const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {
    cwd: root,
    stdio: 'pipe',
  });

/** Replaces the contract of the working tree with an edited copy of the committed one. */
function edit(from, to) {
  assert.ok(original.includes(from), `the contract no longer contains: ${from}`);
  writeFileSync(join(root, PROTO), original.replace(from, to));
}

// A repository whose tag "empty" has no contract and whose tag "base" has the current one
before(() => {
  root = mkdtempSync(join(tmpdir(), 'check-breaking-'));
  git('init', '--quiet');
  git('commit', '--quiet', '--allow-empty', '-m', 'empty');
  git('tag', 'empty');
  const target = join(root, 'libs/contracts/proto');
  mkdirSync(target, { recursive: true });
  cpSync(join(MODULE, 'buf.yaml'), join(target, 'buf.yaml'));
  cpSync(join(MODULE, 'barriomarket'), join(target, 'barriomarket'), { recursive: true });
  original = readFileSync(join(root, PROTO), 'utf8');
  git('add', '.');
  git('commit', '--quiet', '-m', 'base');
  git('tag', 'base');
});

after(() => rmSync(root, { recursive: true, force: true }));

test('a renumbered field fails', () => {
  edit('string tenant_id = 2;', 'string tenant_id = 9;');
  const { code, message } = checkBreaking('base', root);
  assert.equal(code, 1);
  assert.match(message, /dispatch\.proto/);
});

test('a removed file fails', () => {
  rmSync(join(root, PROTO));
  writeFileSync(
    join(root, 'libs/contracts/proto/barriomarket/fleet/v1/other.proto'),
    'syntax = "proto3";\npackage barriomarket.fleet.v1;\nmessage Other {}\n',
  );
  assert.equal(checkBreaking('base', root).code, 1);
  rmSync(join(root, 'libs/contracts/proto/barriomarket/fleet/v1/other.proto'));
});

test('a new field passes', () => {
  edit('  TripStatus final_status = 2;', '  TripStatus final_status = 2;\n  string note = 3;');
  const { code, message } = checkBreaking('base', root);
  assert.equal(code, 0);
  assert.match(message, /^OK/);
});

test('a base without contracts is skipped, and says so', () => {
  const { code, message } = checkBreaking('empty', root);
  assert.equal(code, 0);
  assert.match(message, /^SKIPPED/);
});

test('an unknown base or no base is an error', () => {
  assert.equal(checkBreaking('no-such-ref', root).code, 2);
  assert.equal(checkBreaking('', root).code, 2);
});
