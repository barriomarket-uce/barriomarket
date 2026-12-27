// Checks the dispatch and projection side of the PROD load test (infra/k6/prod-load.js, BM-35),
// like verify-dispatch.ts does for the release gate. Run it after k6 with
// `npx nx run e2e-tests:prod-load-verify` (scripts/academy/prod-load.sh does it):
//   1. reads the k6 summary (K6_SUMMARY_PATH, default prod-load-summary.json at the repository
//      root) with the HTTP figures of the phase:load requests only;
//   2. signs in the owner of the demo tenant with Cognito and lists, through Kong, the orders
//      created since the start of the run (startedAt of the summary), waiting up to
//      VERIFY_TIMEOUT_MS (60 s) until every completed flow is READY_FOR_PICKUP and settled
//      (with a courier: ASSIGNED, IN_TRANSIT or DELIVERED; or DispatchFailed);
//   3. scrapes every pod of fleet-dispatch-engine (FLEET_METRICS_URLS) and of order-query-service
//      (ORDER_QUERY_METRICS_URLS), comma-separated, and adds their histograms;
//   4. applies PROD_LIMITS: dispatch p99 < 1 s, projection lag p95 < 500 ms, HTTP errors < 0.1 %
//      and p95 < 500 ms.
// Environment: BASE_URL (Kong), COGNITO_REGION (us-east-1), COGNITO_CLIENT_ID (bm-api),
// PROD_LOAD_OWNER_USERNAME / PROD_LOAD_OWNER_PASSWORD (never printed), FLEET_METRICS_URLS,
// ORDER_QUERY_METRICS_URLS, K6_SUMMARY_PATH, VERIFY_TIMEOUT_MS. The Markdown report goes to stdout
// and to prod-load-report.md at the repository root.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listOrdersSince, required, signIn } from '../lib/gateway-session.js';
import { parseHistogram } from '../lib/histogram.js';
import { evaluateLoad, PROD_LIMITS, PROJECTED_TOPICS, readK6Summary, type LoadObservation } from './evaluate.js';
import { classifyOrders, isSettled, joinExpositions, urlList, type RunOrders } from './prod-observation.js';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

async function scrapeAll(urls: string[]): Promise<string> {
  const texts = await Promise.all(
    urls.map(async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
      return response.text();
    }),
  );
  return joinExpositions(texts);
}

async function main(): Promise<number> {
  const summaryPath = resolve(REPOSITORY_ROOT, process.env['K6_SUMMARY_PATH'] ?? 'prod-load-summary.json');
  const timeoutMs = Number(process.env['VERIFY_TIMEOUT_MS'] ?? 60_000);
  const summary = JSON.parse(readFileSync(summaryPath, 'utf8')) as { startedAt?: unknown };
  if (typeof summary.startedAt !== 'string') throw new Error('k6 summary without startedAt (run infra/k6/prod-load.js)');
  const k6 = readK6Summary(summary, { tag: 'phase:load' });

  const baseUrl = required('BASE_URL').replace(/\/+$/, '');
  const fleetUrls = urlList(process.env['FLEET_METRICS_URLS']);
  const queryUrls = urlList(process.env['ORDER_QUERY_METRICS_URLS']);
  if (fleetUrls.length === 0 || queryUrls.length === 0) throw new Error('FLEET_METRICS_URLS and ORDER_QUERY_METRICS_URLS are required');
  const token = await signIn(required('PROD_LOAD_OWNER_USERNAME'), required('PROD_LOAD_OWNER_PASSWORD'));

  const deadline = Date.now() + timeoutMs;
  let run: RunOrders = classifyOrders(await listOrdersSince(baseUrl, token, summary.startedAt));
  while (!isSettled(run, k6.flowsCompleted) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    run = classifyOrders(await listOrdersSince(baseUrl, token, summary.startedAt));
  }

  const fleetMetrics = await scrapeAll(fleetUrls);
  const queryMetrics = await scrapeAll(queryUrls);
  const observation: LoadObservation = {
    ...k6,
    ...run,
    dispatch: parseHistogram(fleetMetrics, 'dispatch_assignment_seconds'),
    projection: {
      lag: parseHistogram(queryMetrics, 'order_projection_lag_seconds'),
      lagByTopic: Object.fromEntries(
        PROJECTED_TOPICS.map((topic) => [topic, parseHistogram(queryMetrics, 'order_projection_lag_seconds', { topic })]),
      ),
      endToEnd: parseHistogram(queryMetrics, 'order_projection_end_to_end_seconds'),
    },
  };
  const verdict = evaluateLoad(observation, PROD_LIMITS);
  const report = [
    verdict.markdown,
    `Pods scraped: ${fleetUrls.length} fleet-dispatch-engine, ${queryUrls.length} order-query-service.`,
    '',
  ].join('\n');
  console.log(report);
  if (verdict.missingAssignments.length > 0) {
    console.log(`Orders without a courier: ${verdict.missingAssignments.slice(0, 20).join(', ')}`);
  }
  writeFileSync(resolve(REPOSITORY_ROOT, 'prod-load-report.md'), `${report}\n`);
  return verdict.passed ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
