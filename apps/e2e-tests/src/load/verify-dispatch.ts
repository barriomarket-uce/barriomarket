// Checks the dispatch side of the k6 load test (release gate, BM-26). Run it after k6 with
// `npx nx run e2e-tests:load-verify`:
//   1. reads the k6 summary (K6_SUMMARY_PATH, default k6-summary.json at the repository root);
//   2. reads order-events, order-ready-topic and fleet-events from the beginning and keeps the events of the run,
//      waiting up to VERIFY_TIMEOUT_MS (60 s) for the assignments. The orders of a run are the ones of its
//      customer, load-<RUN_ID>, which only OrderCreated names;
//   3. reads /metrics of fleet-dispatch-engine (FLEET_METRICS_URL) and computes the p99 of
//      dispatch_assignment_seconds by bucket interpolation;
//   4. reads /actuator/prometheus of order-query-service (ORDER_QUERY_METRICS_URL) and computes the
//      p95 of order_projection_lag_seconds (in total and per topic) and of
//      order_projection_end_to_end_seconds (BM-34, ADR-003).
// It fails if a ready order has no CourierAssigned, if any order ends in DispatchFailed, if the
// dispatch p99 is 1 s or more, if the projection lag p95 is 500 ms or more, or if the k6
// thresholds were broken. The end-to-end p95 is only reported. The Markdown report goes to stdout,
// to dispatch-report.md at the repository root and, in GitHub Actions, to the job summary.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../lib/config.js';
import { EventCollector, type CollectedEvent } from '../lib/event-collector.js';
import { parseHistogram } from '../lib/histogram.js';
import { evaluateLoad, PROJECTED_TOPICS, readK6Summary, type LoadObservation } from './evaluate.js';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

async function main(): Promise<number> {
  const config = loadConfig();
  const summaryPath = resolve(REPOSITORY_ROOT, process.env['K6_SUMMARY_PATH'] ?? 'k6-summary.json');
  const timeoutMs = Number(process.env['VERIFY_TIMEOUT_MS'] ?? 60_000);
  const k6 = readK6Summary(JSON.parse(readFileSync(summaryPath, 'utf8')), { tag: 'scenario:order_flows' });
  const customerId = `load-${k6.runId}`;

  const collector = await EventCollector.start({
    brokers: config.kafkaBrokers,
    schemaRegistryUrl: config.schemaRegistryUrl,
    topics: ['order-events', 'order-ready-topic', 'fleet-events'],
    from: 'beginning',
  });
  const idsOf = (type: string, isOfRun: (event: CollectedEvent) => boolean): Set<string> =>
    new Set(
      collector
        .events()
        .filter((event) => event.eventType === type && isOfRun(event))
        .map((event) => String(event.value['orderId'])),
    );
  const ofRun = (type: string): Set<string> => {
    const created = idsOf('OrderCreated', (event) => event.value['customerId'] === customerId);
    return idsOf(type, (event) => created.has(String(event.value['orderId'])));
  };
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

  const scrape = (url: string): Promise<string> =>
    fetch(url).then((response) => {
      if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
      return response.text();
    });
  const metrics = await scrape(config.fleetMetricsUrl);
  // The projection may still be applying the last events when the assignments are already in Kafka.
  const projectionMetrics = await waitForProjection(scrape, config.orderQueryMetricsUrl, k6.flowsCompleted, timeoutMs);
  const observation: LoadObservation = {
    ...k6,
    readyOrders: ofRun('OrderReadyForPickup'),
    assignedOrders: ofRun('CourierAssigned'),
    failedOrders: ofRun('DispatchFailed'),
    dispatch: parseHistogram(metrics, 'dispatch_assignment_seconds'),
    projection: {
      lag: parseHistogram(projectionMetrics, 'order_projection_lag_seconds'),
      lagByTopic: Object.fromEntries(
        PROJECTED_TOPICS.map((topic) => [topic, parseHistogram(projectionMetrics, 'order_projection_lag_seconds', { topic })]),
      ),
      endToEnd: parseHistogram(projectionMetrics, 'order_projection_end_to_end_seconds'),
    },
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

/**
 * Scrapes order-query-service until fleet-events has at least one projected event per completed
 * flow (the CourierAssigned of the run) or the timeout passes, and returns the last scrape.
 */
async function waitForProjection(
  scrape: (url: string) => Promise<string>,
  url: string,
  flows: number,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let text = await scrape(url);
  while ((parseHistogram(text, 'order_projection_lag_seconds', { topic: 'fleet-events' })?.count ?? 0) < flows && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    text = await scrape(url);
  }
  return text;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
