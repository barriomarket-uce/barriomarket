// What the pods observed during the PROD load test (BM-50). Pure: verify-prod-load.ts reads the pods. Their histograms
// count since each pod started, so what they had before k6 is taken away pod by pod, and only then they are added.
import { addHistograms, counterValue, histogramSince, parseHistogram, type Histogram } from '../lib/histogram.js';
import { PROJECTED_TOPICS, type ProjectionObservation } from './evaluate.js';

/** Services whose histograms are read, with the one that the table of the pods shows. */
export const MEASURED = {
  'fleet-dispatch-engine': 'dispatch_assignment_seconds',
  'order-query-service': 'order_projection_lag_seconds',
} as const;
export type MeasuredService = keyof typeof MEASURED;
export const SERVICES = Object.keys(MEASURED) as MeasuredService[];

/** A pod, known by its name: its position and its local port change between two reads. */
export interface PodName {
  service: MeasuredService;
  pod: string;
}

export interface PodMetrics extends PodName {
  /** Text of its metrics, or undefined if it did not answer. */
  exposition: string | undefined;
}

export type PodState = 'same' | 'new' | 'restarted' | 'counters lost' | 'gone' | 'no answer';

export interface PodReport extends PodName {
  state: PodState;
  /** Observations that it had before the load. */
  before: number;
  /** Observations during the load; undefined if they are not known. */
  during: number | undefined;
}

export interface LoadMeasure {
  dispatch: Histogram | undefined;
  projection: ProjectionObservation;
  pods: PodReport[];
  /** Why the histograms do not hold the whole load. Empty when they do. */
  reasons: string[];
}

interface Reading extends PodName {
  state: PodState;
  before: string;
  after: string;
}

const LAG = 'order_projection_lag_seconds';
const END_TO_END = 'order_projection_end_to_end_seconds';

/**
 * The Go services add the boot time of the node to it, which moves when the clock of the node is corrected: up to 2 s in 3
 * minutes in the local cluster, without a restart. The process of a restart starts after the baseline, and by then the
 * pod was ready and the couriers were connected: more than this after the first start.
 */
const CLOCK_DRIFT_S = 5;

/** The Go and the Java services publish it: it changes when the container restarts, and the name of the pod does not. */
const startOf = (exposition: string): number | undefined => counterValue(exposition, 'process_start_time_seconds') || undefined;

/** What one pod observed during the load. lost: the counters went back. */
function sinceBaseline({ before, after }: Reading, metric: string, where: Record<string, string>): { histogram?: Histogram; lost: boolean } {
  const base = parseHistogram(before, metric, where);
  const now = parseHistogram(after, metric, where);
  // Micrometer publishes a histogram, or a topic, with its first observation: without a baseline, it starts at zero
  if (now === undefined) return { lost: base !== undefined };
  const histogram = histogramSince(base, now);
  return { histogram, lost: histogram === undefined };
}

/**
 * Takes the baseline away from the pods that were read after the load. readyPods are the ones that the cluster has
 * right after that read. When there are reasons, the histograms only hold the part of the load that is known.
 */
export function measureLoad(before: readonly PodMetrics[], after: readonly PodMetrics[], readyPods: readonly PodName[] = []): LoadMeasure {
  const key = ({ service, pod }: PodName) => `${service}/${pod}`;
  const baseline = new Map(before.map((pod) => [key(pod), pod]));
  const read = new Set(after.map(key));
  const reasons: string[] = [];
  const readings: Reading[] = [];

  for (const pod of after) {
    const { service, pod: name, exposition } = pod;
    const base = baseline.get(key(pod));
    if (exposition === undefined) {
      reasons.push(`${name}: it did not answer after the load, and its observations are lost`);
      readings.push({ service, pod: name, state: 'no answer', before: base?.exposition ?? '', after: '' });
      continue;
    }
    const started = startOf(exposition);
    const startedBefore = base === undefined ? undefined : startOf(base.exposition ?? '');
    if (started === undefined || (base !== undefined && startedBefore === undefined)) {
      reasons.push(`${name}: it does not publish process_start_time_seconds, so a restart would not be seen`);
    }
    if (base === undefined) {
      readings.push({ service, pod: name, state: 'new', before: '', after: exposition });
    } else if (started !== undefined && startedBefore !== undefined && Math.abs(started - startedBefore) > CLOCK_DRIFT_S) {
      reasons.push(`${name}: it restarted during the load, and what it had observed is lost`);
      readings.push({ service, pod: name, state: 'restarted', before: base.exposition ?? '', after: exposition });
    } else {
      readings.push({ service, pod: name, state: 'same', before: base.exposition ?? '', after: exposition });
    }
  }
  for (const pod of before) {
    if (read.has(key(pod))) continue;
    reasons.push(`${pod.pod}: it disappeared during the load, and its observations are lost`);
    readings.push({ service: pod.service, pod: pod.pod, state: 'gone', before: pod.exposition ?? '', after: '' });
  }
  for (const pod of readyPods) {
    if (!read.has(key(pod))) reasons.push(`${pod.pod}: it became ready after the pods were listed, and it was not read`);
  }

  const lost = new Set<string>();
  const during = (service: MeasuredService, metric: string, where: Record<string, string> = {}): Histogram | undefined => {
    const histograms = readings.flatMap((reading) => {
      if (reading.service !== service || reading.state === 'gone' || reading.state === 'no answer') return [];
      // The new process started during the load: everything that it counted is of the load
      const since = sinceBaseline(reading.state === 'restarted' ? { ...reading, before: '' } : reading, metric, where);
      if (since.lost) lost.add(reading.pod);
      return since.histogram === undefined ? [] : [since.histogram];
    });
    return histograms.length === 0 ? undefined : addHistograms(histograms);
  };
  const dispatch = during('fleet-dispatch-engine', MEASURED['fleet-dispatch-engine']);
  const projection: ProjectionObservation = {
    lag: during('order-query-service', LAG),
    lagByTopic: Object.fromEntries(PROJECTED_TOPICS.map((topic) => [topic, during('order-query-service', LAG, { topic })])),
    endToEnd: during('order-query-service', END_TO_END),
  };
  for (const pod of lost) reasons.push(`${pod}: its counters went back, and what it had observed is lost`);

  const pods = readings.map((reading): PodReport => {
    const { service, pod } = reading;
    const metric = MEASURED[service];
    const state = lost.has(pod) ? 'counters lost' : reading.state;
    const known = state === 'same' || state === 'new';
    return {
      service,
      pod,
      state,
      before: parseHistogram(reading.before, metric)?.count ?? 0,
      during: known ? (sinceBaseline(reading, metric, {}).histogram?.count ?? 0) : undefined,
    };
  });
  return { dispatch, projection, pods, reasons };
}
