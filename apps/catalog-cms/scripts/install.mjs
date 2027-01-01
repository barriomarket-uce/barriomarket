// Installs the dependencies of this project, which is not an npm workspace: Strapi needs React 18, and the web
// has 19. The Nx targets that need them run this first, so the CI installs them only when the project is affected.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const stamp = join(root, 'node_modules', '.installed-lock');
const wanted = createHash('sha256').update(readFileSync(join(root, 'package-lock.json'))).digest('hex');

if (existsSync(stamp) && readFileSync(stamp, 'utf8') === wanted) {
  console.log('The dependencies match package-lock.json.');
} else {
  const npmCi = join(root, '..', '..', 'tools', 'npm', 'npm-ci.mjs');
  const { status } = spawnSync(process.execPath, [npmCi, '--no-audit', '--no-fund'], { cwd: root, stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
  writeFileSync(stamp, wanted);
}
