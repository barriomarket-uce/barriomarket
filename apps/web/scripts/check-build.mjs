// Fails the build when out/ has something of development (the server screen or the key of its address), or when a
// page that has no map loads Leaflet, or when the address of the map is in more than one place, or when Swagger UI is
// missing or reaches another page. It also writes what each page of the app weighs.
import { gzipSync } from 'node:zlib';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../out/', import.meta.url));
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const FORBIDDEN = ['bm.dev.server', 'Dirección de Kong'];
const PAGE_WITH_MAP = 'cliente/pedido.html';
const TILES = 'tile.openstreetmap.org';

const filesOf = (directory) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));

const files = filesOf(OUT);
const texts = new Map(
  files.filter((path) => /\.(html|js|txt|map)$/.test(path)).map((path) => [path, readFileSync(join(OUT, path), 'utf8')]),
);
const problems = files.filter((path) => basename(path).startsWith('servidor')).map((path) => `${path}: development route`);
for (const [path, text] of texts) {
  for (const mark of FORBIDDEN) if (text.includes(mark)) problems.push(`${path}: contains "${mark}"`);
}
if (files.length === 0) problems.push('out/ is empty');

// Leaflet is in a file of its own. A page may name it only through its scripts, to load it later
const scripts = [...texts].filter(([path]) => path.endsWith('.js'));
const leaflet = scripts.filter(([, text]) => text.includes('leaflet-container')).map(([path]) => basename(path));
if (leaflet.length === 0) problems.push('Leaflet is not in out/: this check needs another mark');
const loaders = scripts.filter(([, text]) => leaflet.some((name) => text.includes(name))).map(([path]) => basename(path));
for (const [path, text] of texts) {
  if (!path.endsWith('.html')) continue;
  if (leaflet.some((name) => text.includes(name))) problems.push(`${path}: loads Leaflet from the start`);
  if (path !== PAGE_WITH_MAP && loaders.some((name) => text.includes(name))) problems.push(`${path}: it has no map and can load Leaflet`);
}

// Swagger UI is 2 MB: only /docs/api has it, and that page has nothing of the app
const API_DOCS = 'docs/api.html';
const inDocs = (path) => path === API_DOCS || path.startsWith('docs/api/');
if (!texts.has(API_DOCS)) problems.push(`${API_DOCS} is missing: run build-api-docs.mjs before this check`);
else if (texts.get(API_DOCS).includes('/_next/')) problems.push(`${API_DOCS}: loads files of the app`);
for (const [path, text] of texts) {
  if (!inDocs(path) && /swagger-ui|docs\/api/i.test(text)) problems.push(`${path}: names Swagger UI, which is only for ${API_DOCS}`);
}

const withTiles = filesOf(SRC).filter((path) => !/\.test\.tsx?$/.test(path) && readFileSync(join(SRC, path), 'utf8').includes(TILES));
if (withTiles.join() !== 'map/tiles.ts') problems.push(`The address of the map must be only in src/map/tiles.ts, and it is in: ${withTiles.join(', ')}`);

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Build checked: ${files.length} files, nothing of development, Leaflet only for ${PAGE_WITH_MAP} and Swagger UI only for ${API_DOCS}`);

// What the browser downloads to open each page, compressed. The map comes later, and is not here
const weights = new Map();
const weightOf = (path) => {
  if (!weights.has(path)) weights.set(path, gzipSync(readFileSync(join(OUT, path))).length);
  return weights.get(path);
};
const kilobytes = (paths) => (paths.reduce((sum, path) => sum + weightOf(path), 0) / 1_000).toFixed(1).padStart(8);
console.log(`\nCompressed kB of each page\n${'JS'.padStart(8)}${'CSS'.padStart(8)}`);
for (const page of files.filter((path) => path.endsWith('.html') && !inDocs(path)).sort()) {
  const named = [...new Set([...texts.get(page).matchAll(/_next\/static\/[^"'\\?]+\.(?:js|css)/g)].map(([path]) => path))];
  console.log(`${kilobytes(named.filter((path) => path.endsWith('.js')))}${kilobytes(named.filter((path) => path.endsWith('.css')))}  ${page}`);
}
