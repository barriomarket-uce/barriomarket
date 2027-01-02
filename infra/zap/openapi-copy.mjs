// Writes the copy of an OpenAPI that ZAP scans (scripts/academy/zap-scan.sh, BM-50). The specs of the services do not change.
//   - The server is the gateway: they declare the relative "/", which ZAP cannot reach.
//   - The values given are the examples of the path parameters with that name. Without them ZAP sends the name
//     of the parameter, and the services answer 404 before they read anything.
//   - A name with the prefix "body." is a property of the request bodies.
//   - only=<path>: the copy has just that path, for a route that is scanned as another user. Without its first slash:
//     with it, Git Bash turns the argument into a Windows path.
// Usage: node infra/zap/openapi-copy.mjs <openapi.yaml> <copy.yaml> <http://gateway> [only=<path>] [[body.]parameter=value...]
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isMap, parseDocument, visit } from 'yaml';

const BODY = 'body.';
const ONLY = 'only';

/** Sets the example of every path parameter with that name. */
function setInPaths(spec, name, value) {
  let found = 0;
  visit(spec, {
    Map(_key, node) {
      if (!isMap(node) || node.get('name') !== name || node.get('in') !== 'path') return;
      node.set('example', value);
      found += 1;
    },
  });
  return found;
}

/** Sets the example of a property in the schema of every request body that has it. */
function setInBodies(spec, property, value) {
  let found = 0;
  visit(spec, {
    Pair(_key, pair) {
      if (pair.key?.value !== 'requestBody') return;
      const reference = pair.value.getIn(['content', 'application/json', 'schema', '$ref']);
      const path = [...String(reference).split('/').slice(1), 'properties', property];
      if (!spec.hasIn(path)) return;
      spec.setIn([...path, 'example'], value);
      found += 1;
    },
  });
  return found;
}

export function scanCopy(text, target, examples = {}) {
  const spec = parseDocument(text);
  if (spec.errors.length > 0) throw spec.errors[0];
  if (spec.toJS().servers?.length !== 1 || spec.getIn(['servers', 0, 'url']) !== '/') {
    throw new Error('the spec must have one server, with the url /');
  }
  spec.setIn(['servers', 0, 'url'], `${target}/`);
  const { [ONLY]: only, ...values } = examples;
  if (only !== undefined) {
    const kept = `/${only}`;
    if (!spec.hasIn(['paths', kept])) throw new Error(`the spec has no path ${kept}`);
    for (const path of Object.keys(spec.toJS().paths)) if (path !== kept) spec.deleteIn(['paths', path]);
  }
  for (const [name, value] of Object.entries(values)) {
    const found = name.startsWith(BODY) ? setInBodies(spec, name.slice(BODY.length), value) : setInPaths(spec, name, value);
    if (found === 0) throw new Error(`the spec has no ${name}${name.startsWith(BODY) ? '' : ' in its paths'}`);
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
