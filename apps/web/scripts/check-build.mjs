// Fails the build when out/ has something of development: the server screen or the key of its address.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = new URL('../out/', import.meta.url);
const FORBIDDEN = ['bm.dev.server', 'Dirección de Kong'];

const files = readdirSync(OUT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
const problems = files.flatMap((entry) => {
  const path = join(entry.parentPath, entry.name);
  if (entry.name.startsWith('servidor')) return [`${path}: development route`];
  if (!/\.(html|js|txt|map)$/.test(entry.name)) return [];
  const text = readFileSync(path, 'utf8');
  return FORBIDDEN.filter((mark) => text.includes(mark)).map((mark) => `${path}: contains "${mark}"`);
});
if (files.length === 0) problems.push('out/ is empty');
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Build checked: ${files.length} files, nothing of development`);
