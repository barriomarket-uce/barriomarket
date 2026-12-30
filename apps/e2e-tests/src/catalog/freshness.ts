// How long a published change takes to show in the API (REQ-02 and REQ-06, BM-56): 20 changes of the price of one
// product, one after another, with the cache full. The time goes from the answer of Strapi to the new price through
// Kong, asked for every 20 ms. The limit is in evaluate.ts. The price ends as it was, also after an error or Ctrl+C.
// Environment, the same in Compose, kind and AWS (README.md has the values of each one):
//   BASE_URL            Kong
//   STRAPI_URL          Strapi, e.g. a port-forward
//   STRAPI_ADMIN_EMAIL, STRAPI_ADMIN_PASSWORD
//   CATALOG_USERNAME, CATALOG_PASSWORD   any user of the API
//   COGNITO_CLIENT_ID, and COGNITO_ENDPOINT or COGNITO_REGION
//   CATALOG_SKU (SKU-PAN-YUCA), CHANGES (20), REPORT_DIR (reports)
// Passwords and tokens are never printed. Exit code: 0 passed, 1 failed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { required, signIn } from '../lib/gateway-session.js';
import { evaluate, type Sample } from './evaluate.js';
import { measureChanges } from './measure.js';
import { StrapiEditor } from './strapi-editor.js';

const log = (text: string) => console.log(`[freshness] ${text}`);
const ms = (value: number | null) => (value === null ? 'not seen' : `${value} ms`);

async function main(): Promise<number> {
  const baseUrl = required('BASE_URL').replace(/\/+$/, '');
  const sku = process.env['CATALOG_SKU'] || 'SKU-PAN-YUCA';
  const changes = Number(process.env['CHANGES'] || 20);
  const interruption = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM'] as const) {
    process.on(name, () => {
      log('Interrupted: restoring the price');
      interruption.abort();
    });
  }

  const token = await signIn(required('CATALOG_USERNAME'), required('CATALOG_PASSWORD'));
  const editor = await StrapiEditor.signIn(
    required('STRAPI_URL').replace(/\/+$/, ''),
    required('STRAPI_ADMIN_EMAIL'),
    required('STRAPI_ADMIN_PASSWORD'),
    sku,
  );
  const read = async () => {
    const response = await fetch(`${baseUrl}/api/v1/products/${encodeURIComponent(sku)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`GET /api/v1/products/${sku} returned ${response.status}`);
    return ((await response.json()) as { price: string }).price;
  };

  const startedAt = new Date().toISOString();
  const onSample = ({ price, visibleMs, fromRequestMs }: Sample) => log(`${price}: ${ms(visibleMs)} (${ms(fromRequestMs)} from the request)`);
  const measured = await measureChanges({ editor, read, changes, signal: interruption.signal, onSample });
  const report = evaluate({ sku, startedAt, expected: changes, ...measured });

  const directory = process.env['REPORT_DIR'] || 'reports';
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `catalog-freshness-${startedAt.replace(/[-:]|\.\d+/g, '')}.json`);
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  log(`median ${ms(report.medianMs)}, maximum ${ms(report.maxMs)}, limit ${report.limitMs} ms`);
  for (const problem of report.problems) log(`PROBLEM: ${problem}`);
  log(`${report.passed ? 'PASSED' : 'FAILED'}: ${file}`);
  return report.passed ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: Error) => {
    console.error(`[freshness] ERROR: ${error.message}`);
    process.exit(1);
  },
);
