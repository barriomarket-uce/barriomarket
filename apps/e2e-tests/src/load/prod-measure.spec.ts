import { describe, expect, it } from 'vitest';
import { histogramQuantile } from '../lib/histogram.js';
import { measureLoad, type PodMetrics } from './prod-measure.js';

const DISPATCH = 'dispatch_assignment_seconds';
const LAG = 'order_projection_lag_seconds';

/** Series of a histogram: counts of up to 0.1 s, up to 0.5 s and all of them. */
function series(metric: string, [fast, medium, all]: [number, number, number], labels = ''): string {
  const prefix = labels === '' ? '' : `${labels},`;
  return [
    `${metric}_bucket{${prefix}le="0.1"} ${fast}`,
    `${metric}_bucket{${prefix}le="0.5"} ${medium}`,
    `${metric}_bucket{${prefix}le="+Inf"} ${all}`,
    `${metric}_sum${labels === '' ? '' : `{${labels}}`} ${all}`,
    `${metric}_count${labels === '' ? '' : `{${labels}}`} ${all}`,
  ].join('\n');
}

const started = (at: number | undefined) => (at === undefined ? '' : `process_start_time_seconds ${at}\n`);
const fleet = (pod: string, counts: [number, number, number], at: number | undefined = 1.7e9): PodMetrics => ({
  service: 'fleet-dispatch-engine',
  pod,
  exposition: started(at) + series(DISPATCH, counts),
});
const query = (pod: string, topics: Record<string, [number, number, number]>, at: number | undefined = 1.7e9): PodMetrics => ({
  service: 'order-query-service',
  pod,
  exposition: started(at) + Object.entries(topics).flatMap(([topic, counts]) => [series(LAG, counts, `topic="${topic}"`), series('order_projection_end_to_end_seconds', counts, `topic="${topic}"`)]).join('\n'),
});

describe('measureLoad', () => {
  it('leaves out what every pod had observed before the load, and adds the pods', () => {
    const { dispatch, pods, reasons } = measureLoad([fleet('a', [0, 0, 100]), fleet('b', [0, 50, 100])], [fleet('a', [8, 8, 108]), fleet('b', [2, 56, 106])]);
    expect(reasons).toEqual([]);
    expect(dispatch?.buckets.map(({ count }) => count)).toEqual([10, 14, 14]);
    expect(dispatch?.count).toBe(14);
    expect(histogramQuantile(0.5, dispatch ?? { buckets: [], count: 0, sum: 0 })).toBeCloseTo(0.07, 10);
    expect(pods).toEqual([
      { service: 'fleet-dispatch-engine', pod: 'a', state: 'same', before: 100, during: 8 },
      { service: 'fleet-dispatch-engine', pod: 'b', state: 'same', before: 100, during: 6 },
    ]);
  });

  it('knows the pods by their name, not by their position', () => {
    const before = [fleet('a', [5, 5, 5]), fleet('b', [90, 90, 90])];
    const after = [fleet('a', [15, 15, 15]), fleet('b', [91, 91, 91])];
    expect(measureLoad(before, after.toReversed()).dispatch).toEqual(measureLoad(before, after).dispatch);
    expect(measureLoad(before, after.toReversed()).dispatch?.count).toBe(11);
  });

  it('counts a new pod from zero', () => {
    const { dispatch, pods, reasons } = measureLoad([fleet('a', [5, 5, 5])], [fleet('a', [9, 9, 9]), fleet('new', [3, 3, 3], 1.8e9)]);
    expect(reasons).toEqual([]);
    expect(dispatch?.count).toBe(7);
    expect(pods[1]).toMatchObject({ pod: 'new', state: 'new', before: 0, during: 3 });
  });

  it('tells a pod whose counters went back', () => {
    const { reasons, pods } = measureLoad([fleet('a', [10, 10, 12])], [fleet('a', [3, 3, 3])]);
    expect(reasons).toEqual(['a: its counters went back, and what it had observed is lost']);
    expect(pods[0]).toMatchObject({ state: 'counters lost', during: undefined });
  });

  it('tells a pod that restarted, also when its counters did not go back', () => {
    const { reasons, pods, dispatch } = measureLoad([fleet('a', [0, 0, 0])], [fleet('a', [5, 5, 5], 1.8e9)]);
    expect(reasons).toEqual(['a: it restarted during the load, and what it had observed is lost']);
    expect(pods[0]).toMatchObject({ state: 'restarted', during: undefined });
    // Partial: all that the new process counted is of the load
    expect(dispatch?.count).toBe(5);
  });

  it('does not take a correction of the clock of the node for a restart', () => {
    const { reasons, pods, dispatch } = measureLoad([fleet('a', [5, 5, 5], 1798460186.25)], [fleet('a', [41, 41, 41], 1798460187.25)]);
    expect(reasons).toEqual([]);
    expect(pods[0]).toMatchObject({ state: 'same', during: 36 });
    expect(dispatch?.count).toBe(36);
    expect(measureLoad([fleet('a', [5, 5, 5], 1798460186)], [fleet('a', [41, 41, 41], 1798460196)]).pods[0]?.state).toBe('restarted');
  });

  it('tells a pod that disappeared or that does not answer', () => {
    const gone = measureLoad([fleet('a', [5, 5, 5]), fleet('b', [5, 5, 5])], [fleet('b', [9, 9, 9])]);
    expect(gone.reasons).toEqual(['a: it disappeared during the load, and its observations are lost']);
    expect(gone.pods).toContainEqual({ service: 'fleet-dispatch-engine', pod: 'a', state: 'gone', before: 5, during: undefined });
    expect(gone.dispatch?.count).toBe(4);

    const silent = measureLoad([fleet('a', [5, 5, 5])], [{ ...fleet('a', [0, 0, 0]), exposition: undefined }]);
    expect(silent.reasons).toEqual(['a: it did not answer after the load, and its observations are lost']);
    expect(silent.dispatch).toBeUndefined();
  });

  it('tells a pod without the time of its start, before or after the load', () => {
    const reason = 'a: it does not publish process_start_time_seconds, so a restart would not be seen';
    const none = { ...fleet('a', [9, 9, 9]), exposition: series(DISPATCH, [9, 9, 9]) };
    expect(measureLoad([fleet('a', [5, 5, 5])], [none]).reasons).toEqual([reason]);
    expect(measureLoad([none], [fleet('a', [12, 12, 12])]).reasons).toEqual([reason]);
    expect(measureLoad([], [none]).reasons).toEqual([reason]);
  });

  it('tells a ready pod that was not read', () => {
    const pods = [fleet('a', [5, 5, 5])];
    const late = { service: 'fleet-dispatch-engine', pod: 'late' } as const;
    expect(measureLoad(pods, pods, [...pods, late]).reasons).toEqual(['late: it became ready after the pods were listed, and it was not read']);
  });

  it('takes the baseline away from the projection lag, in total and by topic', () => {
    const before = [query('q1', { 'order-events': [0, 0, 100] }), query('q2', { 'order-events': [10, 10, 10], 'fleet-events': [0, 0, 40] })];
    const after = [
      // The first order-ready-topic of q1 arrives during the load
      query('q1', { 'order-events': [20, 20, 120], 'order-ready-topic': [2, 2, 2] }),
      query('q2', { 'order-events': [15, 15, 15], 'fleet-events': [4, 4, 44] }),
    ];
    const { projection, reasons, pods } = measureLoad(before, after);
    expect(reasons).toEqual([]);
    expect(projection.lag?.count).toBe(31);
    expect(projection.lag?.buckets.map(({ count }) => count)).toEqual([31, 31, 31]);
    expect(Object.fromEntries(Object.entries(projection.lagByTopic).map(([topic, histogram]) => [topic, histogram.count]))).toEqual({
      'order-events': 25,
      'order-ready-topic': 2,
      'fleet-events': 4,
    });
    expect(projection.endToEnd?.count).toBe(31);
    expect(pods.map(({ before: had, during }) => [had, during])).toEqual([[100, 22], [50, 9]]);
  });

  it('has no histogram when nothing was observed', () => {
    const { dispatch, projection } = measureLoad([query('q1', {})], [query('q1', {})]);
    expect(dispatch).toBeUndefined();
    expect(projection.lag).toBeUndefined();
  });
});
