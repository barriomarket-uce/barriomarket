import { describe, expect, it } from 'vitest';
import { isReplaced, podsOf, type Pod } from './kube.js';

const pod = (name: string, state: Partial<Pod> = {}): Pod => ({ name, ready: true, terminating: false, ...state });

describe('isReplaced', () => {
  it('needs every replica ready and none of the old pods', () => {
    expect(isReplaced([pod('b'), pod('c')], ['a'], 2)).toBe(true);
    expect(isReplaced([pod('b')], ['a'], 2)).toBe(false);
    expect(isReplaced([pod('b'), pod('c', { ready: false })], ['a'], 2)).toBe(false);
    expect(isReplaced([pod('b'), pod('a')], ['a'], 2)).toBe(false);
    expect(isReplaced([pod('b'), pod('c', { terminating: true })], ['a'], 2)).toBe(false);
  });

  it('waits for the old pod that is still closing', () => {
    expect(isReplaced([pod('b'), pod('a', { terminating: true })], ['a'], 1)).toBe(false);
  });
});

it('podsOf reads the readiness and the deletion', () => {
  expect(
    podsOf({
      items: [
        { metadata: { name: 'a' }, status: { conditions: [{ type: 'Ready', status: 'True' }] } },
        { metadata: { name: 'b', deletionTimestamp: '2026-12-30T00:00:00Z' }, status: {} },
      ],
    }),
  ).toEqual([pod('a'), pod('b', { ready: false, terminating: true })]);
});
