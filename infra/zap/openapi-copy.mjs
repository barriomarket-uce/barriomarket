// Writes the copy of an OpenAPI that ZAP scans (scripts/academy/zap-scan.sh, BM-50). The specs of the services do not change.
//   - The server is the gateway: they declare the relative "/", which ZAP cannot reach.
//   - With an order id, it is the example of every orderId of a path. Without it ZAP sends the name of the
//     parameter, and the services answer 404 before they read an order.
// Usage: node infra/zap/openapi-copy.mjs <openapi.yaml> <copy.yaml> <http://gateway> [order id]
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isMap, parseDocument, visit } from 'yaml';

export function scanCopy(text, target, orderId) {
  const spec = parseDocument(text);
  if (spec.errors.length > 0) throw spec.errors[0];
  if (spec.toJS().servers?.length !== 1 || spec.getIn(['servers', 0, 'url']) !== '/') {
    throw new Error('the spec must have one server, with the url /');
  }
  spec.setIn(['servers', 0, 'url'], `${target}/`);
  if (orderId) {
    let found = 0;
    visit(spec, {
      Map(_key, node) {
        if (!isMap(node) || node.get('name') !== 'orderId' || node.get('in') !== 'path') return;
        node.set('example', orderId);
        found += 1;
      },
    });
    if (found === 0) throw new Error('the spec has no orderId in its paths');
  }
  return spec.toString();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [source, copy, target, orderId] = process.argv.slice(2);
  try {
    writeFileSync(copy, scanCopy(readFileSync(source, 'utf8'), target, orderId));
  } catch (error) {
    console.error(`${source}: ${error.message}`);
    process.exit(1);
  }
}
