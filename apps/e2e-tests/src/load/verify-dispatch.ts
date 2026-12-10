// Checks the dispatch side of the k6 load test (release gate, BM-26). Run it after k6 with
// `npx nx run e2e-tests:load-verify`:
//   1. reads the k6 summary (K6_SUMMARY_PATH, default k6-summary.json at the repository root);
//   2. reads order-ready-topic and fleet-events from the beginning and keeps the events of the run
//      (tenantId prefix load-<runId>-), waiting up to VERIFY_TIMEOUT_MS (60 s) for the assignments;
//   3. reads /metrics of fleet-dispatch-engine (FLEET_METRICS_URL) and computes the p99 of
//      dispatch_assignment_seconds by bucket interpolation.
// It fails if a ready order has no CourierAssigned, if any order ends in DispatchFailed, if the
// p99 is 1 s or more, or if the k6 thresholds were broken. The Markdown report goes to stdout,
// to dispatch-report.md at the repository root and, in GitHub Actions, to the job summary.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../lib/config.js';
import { EventCollector } from '../lib/event-collector.js';
import { parseHistogram } from '../lib/histogram.js';
import { evaluateLoad, readK6Summary, type LoadObservation } from './evaluate.js';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

async function main(): Promise<number> {
  const config = loadConfig();
  const summaryPath = resolve(REPOSITORY_ROOT, process.env['K6_SUMMARY_PATH'] ?? 'k6-summary.json');
  const timeoutMs = Number(process.env['VERIFY_TIMEOUT_MS'] ?? 60_000);
  const k6 = readK6Summary(JSON.parse(readFileSync(summaryPath, 'utf8')));
  const prefix = `load-${k6.runId}-`;

  const collector = await EventCollector.start({
    brokers: config.kafkaBrokers,
    schemaRegistryUrl: config.schemaRegistryUrl,
    topics: ['order-ready-topic', 'fleet-events'],
    from: 'beginning',
  });
  const ofRun = (type: string): Set<string> =>
    new Set(
      collector
        .events()
        .filter((event) => event.eventType === type && String(event.value['tenantId']).startsWith(prefix))
        .map((event) => String(event.value['orderId'])),
    );
  try {
    await collector.waitUntil(() => {
      const ready = ofRun('OrderReadyForPickup');
      const settled = new Set([...ofRun('CourierAssigned'), ...ofRun('DispatchFailed')]);
      const done = ready.size >= k6.flowsCompleted && [...ready].every((orderId) => settled.has(orderId));
      return done ? true : undefined;
    }, timeoutMs);
  } finally {
    await collector.stop();
  }

  const metrics = await fetch(config.fleetMetricsUrl).then((response) => {
    if (!response.ok) throw new Error(`GET ${config.fleetMetricsUrl}: ${response.status}`);
    return response.text();
  });
  const observation: LoadObservation = {
    ...k6,
    readyOrders: ofRun('OrderReadyForPickup'),
    assignedOrders: ofRun('CourierAssigned'),
    failedOrders: ofRun('DispatchFailed'),
    dispatch: parseHistogram(metrics, 'dispatch_assignment_seconds'),
  };
  const verdict = evaluateLoad(observation);

  console.log(verdict.markdown);
  if (verdict.missingAssignments.length > 0) {
    console.log(`Orders without CourierAssigned: ${verdict.missingAssignments.slice(0, 20).join(', ')}`);
  }
  writeFileSync(resolve(REPOSITORY_ROOT, 'dispatch-report.md'), `${verdict.markdown}\n`);
  const jobSummary = process.env['GITHUB_STEP_SUMMARY'];
  if (jobSummary) appendFileSync(jobSummary, `${verdict.markdown}\n`);
  return verdict.passed ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
