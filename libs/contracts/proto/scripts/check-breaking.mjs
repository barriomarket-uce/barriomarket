// Fails when the .proto files of the working tree break the ones of a base commit (buf breaking).
//
//   node libs/contracts/proto/scripts/check-breaking.mjs <git ref>
//
// The check is skipped only when the base has no .proto file at all: that is the first version of the
// contracts. A base that cannot be resolved is an error, so a wrong ref never passes unnoticed.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MODULE = 'libs/contracts/proto';
const bufCli = createRequire(import.meta.url).resolve('@bufbuild/buf/bin/buf');

/**
 * @param {string} ref git ref or commit to compare with
 * @param {string} root root of the repository
 * @returns {{ code: number, message: string }} exit code and what to print
 */
export function checkBreaking(ref, root) {
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  if (!ref) return { code: 2, message: 'usage: node check-breaking.mjs <git ref>' };
  let base;
  try {
    base = git('rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`).trim();
  } catch {
    return { code: 2, message: `the base "${ref}" does not exist in this clone; nothing was checked` };
  }

  const files = git('ls-tree', '-r', '--name-only', '-z', base, '--', MODULE).split('\0').filter(Boolean);
  if (!files.some((file) => file.endsWith('.proto'))) {
    return { code: 0, message: `SKIPPED - ${ref} (${base}) has no .proto file: this is their first version` };
  }

  const dir = mkdtempSync(join(tmpdir(), 'buf-base-'));
  try {
    for (const file of files.filter((name) => name.endsWith('.proto') || name === `${MODULE}/buf.yaml`)) {
      const target = join(dir, file.slice(MODULE.length + 1));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, git('show', `${base}:${file}`));
    }
    const result = spawnSync(process.execPath, [bufCli, 'breaking', '--against', dir], {
      cwd: join(root, MODULE),
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      return {
        code: 1,
        message: `FAIL - breaking changes against ${ref} (${base}):\n${result.stdout}${result.stderr}`,
      };
    }
    return { code: 0, message: `OK - no breaking changes against ${ref} (${base})` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const { code, message } = checkBreaking(process.argv[2], root);
  (code === 0 ? console.log : console.error)(message);
  process.exit(code);
}
