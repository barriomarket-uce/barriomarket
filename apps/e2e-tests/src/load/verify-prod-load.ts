// Checks the orders and the latencies of the PROD load test (infra/k6/prod-load.js, BM-35). scripts/academy/prod-load.sh
// runs it twice:
//   baseline, right before k6: reads every pod of fleet-dispatch-engine and order-query-service, and keeps their
//     metrics in metrics-before.json.
//   verify, after k6:
//     1. reads the k6 summary, with the HTTP figures of the phase:load requests only;
//     2. signs in the owner of the demo tenant and lists, through Kong, the orders created since the start of the run
//        (startedAt of the summary), waiting up to VERIFY_TIMEOUT_MS (60 s) until every completed flow is ready and
//        settled (with a courier, or DispatchFailed);
//     3. reads the pods again and takes the baseline of each one away (prod-measure.ts);
//     4. applies PROD_LIMITS (prod-evaluate.ts).
// Environment: FLEET_PODS and ORDER_QUERY_PODS (pod=url, separated by commas; without url, nothing answered there) and
// REPORT_DIR. verify also needs BASE_URL (Kong), COGNITO_CLIENT_ID, COGNITO_ENDPOINT, PROD_LOAD_OWNER_USERNAME /
// PROD_LOAD_OWNER_PASSWORD (never printed) and KUBE_CONTEXT.
// Exit code: 0 passed; 1 failed; 2 not valid: the orders and HTTP passed and the latencies were not measured or,
// in baseline, a pod did not answer and there is nothing to measure from.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listOrdersSince, required, signIn } from '../lib/gateway-session.js';
import { listPods } from '../lib/kube.js';
import { pollUntil } from '../lib/order-query-client.js';
import { readK6Summary } from './evaluate.js';
import { evaluateProdLoad } from './prod-evaluate.js';
import { measureLoad, SERVICES, type LoadMeasure, type MeasuredService, type PodMetrics, type PodName } from './prod-measure.js';
import { classifyOrders, isSettled, podUrls } from './prod-observation.js';

const NAMESPACE = 'bm-apps';
const SCRAPE_TIMEOUT_MS = 15_000;
const PODS: Record<MeasuredService, string> = { 'fleet-dispatch-engine': 'FLEET_PODS', 'order-query-service': 'ORDER_QUERY_PODS' };

const reportFile = (name: string) => join(required('REPORT_DIR'), name);

/** The metrics of every pod. One that does not answer is a result, not an error: the orders are still checked. */
async function scrape(): Promise<PodMetrics[]> {
  const pods = SERVICES.flatMap((service) => podUrls(process.env[PODS[service]]).map((pod) => ({ service, ...pod })));
  return Promise.all(
    pods.map(async ({ service, pod, url }) => {
      const exposition =
        url === '' ? undefined : await fetch(url, { signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS) }).then((response) => (response.ok ? response.text() : undefined), () => undefined);
      return { service, pod, exposition };
    }),
  );
}

async function readyPods(): Promise<PodName[]> {
  const pods = await Promise.all(SERVICES.map(async (service) => (await listPods(NAMESPACE, `app=${service}`)).map((pod) => ({ service, ...pod }))));
  return pods.flat().flatMap(({ service, name, ready, terminating }) => (ready && !terminating ? [{ service, pod: name }] : []));
}

async function baseline(): Promise<number> {
  const pods = await scrape();
  const silent = pods.filter(({ exposition }) => exposition === undefined).map(({ pod }) => pod);
  const without = SERVICES.filter((service) => !pods.some((pod) => pod.service === service));
  if (silent.length > 0 || without.length > 0) {
    console.error(`No baseline: ${[...silent.map((pod) => `${pod} does not answer`), ...without.map((service) => `no pod of ${service}`)].join('; ')}`);
    return 2;
  }
  writeFileSync(reportFile('metrics-before.json'), JSON.stringify(pods));
  console.log(`Baseline of ${pods.map(({ pod }) => pod).join(', ')}`);
  return 0;
}

async function measure(): Promise<LoadMeasure> {
  const before = JSON.parse(readFileSync(reportFile('metrics-before.json'), 'utf8')) as PodMetrics[];
  const after = await scrape();
  writeFileSync(reportFile('metrics-after.json'), JSON.stringify(after));
  try {
    return measureLoad(before, after, await readyPods());
  } catch (error) {
    const measured = measureLoad(before, after);
    const reason = `the pods of the cluster could not be compared with the ones that were read: ${error instanceof Error ? error.message : String(error)}`;
    return { ...measured, reasons: [...measured.reasons, reason] };
  }
}

async function verify(): Promise<number> {
  const summary = JSON.parse(readFileSync(reportFile('prod-load-summary.json'), 'utf8')) as { startedAt?: unknown };
  const startedAt = summary.startedAt;
  if (typeof startedAt !== 'string') throw new Error('k6 summary without startedAt (run infra/k6/prod-load.js)');
  const k6 = readK6Summary(summary, { tag: 'phase:load' });
  const baseUrl = required('BASE_URL').replace(/\/+$/, '');
  const token = await signIn(required('PROD_LOAD_OWNER_USERNAME'), required('PROD_LOAD_OWNER_PASSWORD'));
  const run = await pollUntil(
    async () => classifyOrders(await listOrdersSince(baseUrl, token, startedAt)),
    (orders) => isSettled(orders, k6.flowsCompleted),
    { timeoutMs: Number(process.env['VERIFY_TIMEOUT_MS'] ?? 60_000), intervalMs: 1000 },
  );

  const verdict = evaluateProdLoad({ ...k6, ...run }, await measure());
  console.log(verdict.markdown);
  if (verdict.missingAssignments.length > 0) console.log(`Orders without a courier: ${verdict.missingAssignments.slice(0, 20).join(', ')}`);
  writeFileSync(reportFile('prod-load-report.md'), `${verdict.markdown}\n`);
  return { passed: 0, failed: 1, invalid: 2 }[verdict.outcome];
}

const MODES: Record<string, () => Promise<number>> = { baseline, verify };

async function main(): Promise<number> {
  const mode = MODES[process.argv[2] ?? ''];
  if (mode === undefined) throw new Error('Usage: tsx src/load/verify-prod-load.ts baseline|verify');
  return mode();
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
