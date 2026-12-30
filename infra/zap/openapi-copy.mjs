// Writes the copy of an OpenAPI that ZAP scans (scripts/academy/zap-scan.sh, BM-50). The specs of the services do not change.
//   - The server is the gateway: they declare the relative "/", which ZAP cannot reach.
//   - The values given are the examples of the path parameters with that name. Without them ZAP sends the name
//     of the parameter, and the services answer 404 before they read anything.
// Usage: node infra/zap/openapi-copy.mjs <openapi.yaml> <copy.yaml> <http://gateway> [parameter=value...]
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isMap, parseDocument, visit } from 'yaml';

export function scanCopy(text, target, examples = {}) {
  const spec = parseDocument(text);
  if (spec.errors.length > 0) throw spec.errors[0];
  if (spec.toJS().servers?.length !== 1 || spec.getIn(['servers', 0, 'url']) !== '/') {
    throw new Error('the spec must have one server, with the url /');
  }
  spec.setIn(['servers', 0, 'url'], `${target}/`);
  for (const [name, value] of Object.entries(examples)) {
    let found = 0;
    visit(spec, {
      Map(_key, node) {
        if (!isMap(node) || node.get('name') !== name || node.get('in') !== 'path') return;
        node.set('example', value);
        found += 1;
      },
    });
    if (found === 0) throw new Error(`the spec has no ${name} in its paths`);
  }
  return spec.toString();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [source, copy, target, ...values] = process.argv.slice(2);
  const examples = Object.fromEntries(values.map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]));
  try {
    writeFileSync(copy, scanCopy(readFileSync(source, 'utf8'), target, examples));
  } catch (error) {
    console.error(`${source}: ${error.message}`);
    process.exit(1);
  }
}
