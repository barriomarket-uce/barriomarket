// Writes a copy of an OpenAPI that points at the gateway to scan (scripts/academy/zap-scan.sh, BM-50). The specs of the
// services declare the relative server "/", which ZAP cannot reach.
// Usage: node infra/zap/server-url.mjs <openapi.yaml> <copy.yaml> <http://gateway>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The text with the only server of the spec at target. Fails if it is not the relative one. */
export function withServer(text, target) {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf('servers:');
  const length = start === -1 ? -1 : lines.slice(start + 1).findIndex((line) => /^[^\s#-]/.test(line));
  const end = length === -1 ? lines.length : start + 1 + length;
  // springdoc writes the description before the url, and tracking-service the url first
  const urls = lines.flatMap((line, i) => (start !== -1 && i > start && i < end && /^\s*(- )?url:/.test(line) ? [i] : []));
  if (urls.length !== 1 || !/^\s*(- )?url: ["']?\/["']?\s*$/.test(lines[urls[0]])) throw new Error('the spec must have one server, with the url /');
  lines[urls[0]] = lines[urls[0]].replace(/url:.*$/, () => `url: ${target}/`);
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [source, copy, target] = process.argv.slice(2);
  try {
    writeFileSync(copy, withServer(readFileSync(source, 'utf8'), target));
  } catch (error) {
    console.error(`${source}: ${error.message}`);
    process.exit(1);
  }
}
