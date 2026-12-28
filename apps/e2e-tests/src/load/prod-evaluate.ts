// Result and report of the PROD load test (BM-50). Pure: verify-prod-load.ts gathers what it reads. The report has two
// parts: the orders and HTTP, which are known without the histograms, and the latencies, which may not be measured.
import {
  httpProblems,
  latencyMeasures,
  latencyProblems,
  measureTable,
  orderMeasures,
  orderProblems,
  ordersWithoutCourier,
  PROD_LIMITS,
  REPORT_ONLY,
  runLine,
  type OrdersObservation,
} from './evaluate.js';
import type { LoadMeasure, PodReport } from './prod-measure.js';

export interface ProdLoadVerdict {
  /** passed: exit code 0. failed: 1. invalid: 2, the orders and HTTP passed and the latencies were not measured. */
  outcome: 'passed' | 'failed' | 'invalid';
  orders: { passed: boolean; problems: string[] };
  latencies: { state: 'passed' | 'failed' | 'not measured'; problems: string[]; reasons: string[] };
  missingAssignments: string[];
  markdown: string;
}

/**
 * Why the histograms do not hold the load, and nothing else. The orders of the load are the flows of k6: the API
 * also lists the orders that somebody else created meanwhile.
 */
function reasonsOf(orders: OrdersObservation, { dispatch, projection, reasons }: LoadMeasure): string[] {
  const flows = orders.flowsCompleted + orders.flowsFailed;
  const observed = dispatch?.count ?? 0;
  const assigned = orders.assignedOrders.size;
  const found = [...reasons];
  if (observed > flows) found.push(`dispatch_assignment_seconds has ${observed} observations for ${flows} orders of the load: something else was dispatching`);
  if (assigned > flows) found.push(`${assigned} orders got a courier and the load has ${flows}: something else was dispatching`);
  if (observed === 0) found.push('dispatch_assignment_seconds has no observations of the load');
  else if (observed < assigned) found.push(`dispatch_assignment_seconds has ${observed} observations for ${assigned} orders with a courier: part of the measure is lost`);
  if ((projection.lag?.count ?? 0) === 0) found.push('order_projection_lag_seconds has no observations of the load');
  return found;
}

function podTable(pods: readonly PodReport[]): string[] {
  return [
    '| Service | Pod | State | Observations before the load | During the load |',
    '|---|---|---|---|---|',
    ...pods.map(({ service, pod, state, before, during }) => `| ${service} | ${pod} | ${state} | ${before} | ${during ?? 'unknown'} |`),
  ];
}

const bullets = (lines: readonly string[]): string[] => (lines.length === 0 ? [] : [...lines.map((line) => `- ${line}`), '']);

export function evaluateProdLoad(orders: OrdersObservation, measure: LoadMeasure): ProdLoadVerdict {
  const observation = { ...orders, dispatch: measure.dispatch, projection: measure.projection };
  const problems = [...orderProblems(orders), ...httpProblems(orders, PROD_LIMITS)];
  const reasons = reasonsOf(orders, measure);
  const measured = reasons.length === 0;
  const slow = measured ? latencyProblems(observation, PROD_LIMITS) : [];
  const state = !measured ? 'not measured' : slow.length > 0 ? 'failed' : 'passed';
  const outcome = problems.length > 0 || state === 'failed' ? 'failed' : measured ? 'passed' : 'invalid';

  // Partial values never go next to a limit: they would look as if they were inside it
  const latencies = latencyMeasures(observation, PROD_LIMITS).map((row) =>
    measured ? row : { ...row, value: row.value.startsWith('n/a') ? 'n/a' : `${row.value} (partial)`, limit: row.limit === REPORT_ONLY ? row.limit : 'not checked' },
  );
  const markdown = [
    `### PROD load test (k6) — ${{ passed: 'passed', failed: 'FAILED', invalid: 'NOT VALID' }[outcome]}`,
    '',
    runLine(orders),
    '',
    `#### Orders and HTTP — ${problems.length === 0 ? 'passed' : 'FAILED'}`,
    '',
    ...measureTable(orderMeasures(orders, PROD_LIMITS)),
    '',
    ...bullets(problems),
    `#### Latencies — ${{ passed: 'passed', failed: 'FAILED', 'not measured': 'NOT MEASURED' }[state]}`,
    '',
    ...bullets([...reasons, ...slow]),
    ...measureTable(latencies),
    '',
    'Only what each pod observed during the load: its histograms before k6 are taken away, pod by pod.',
    '',
    ...podTable(measure.pods),
    '',
    'The observations of the pods are `dispatch_assignment_seconds` in fleet-dispatch-engine and `order_projection_lag_seconds` in order-query-service.',
    '',
  ].join('\n');

  return {
    outcome,
    orders: { passed: problems.length === 0, problems },
    latencies: { state, problems: slow, reasons },
    missingAssignments: ordersWithoutCourier(orders),
    markdown,
  };
}
