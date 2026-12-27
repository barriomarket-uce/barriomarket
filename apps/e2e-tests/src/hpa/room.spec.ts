import { describe, expect, it } from 'vitest';
import { cpuMillis, fits, freeRoom, memoryMiB, requestOf, type NodeItem, type PodSpec } from './room.js';

const node = (name: string, spec: NodeItem['spec'] = {}): NodeItem => ({ metadata: { name }, spec, status: { allocatable: { cpu: '1930m', memory: '3372768Ki' } } });
const container = (cpu: string, memory: string) => ({ resources: { requests: { cpu, memory } } });
const pod = (nodeName: string | undefined, memory: string, phase = 'Running'): PodSpec => ({ spec: { nodeName, containers: [container('150m', memory)] }, status: { phase } });

it('reads the quantities of Kubernetes', () => {
  expect(cpuMillis('150m')).toBe(150);
  expect(cpuMillis('2')).toBe(2000);
  expect(cpuMillis()).toBe(0);
  expect(memoryMiB('384Mi')).toBe(384);
  expect(memoryMiB('1Gi')).toBe(1024);
  expect(memoryMiB('2097152')).toBe(2);
  expect(() => memoryMiB('3 cups')).toThrow('Unknown quantity');
});

it('requestOf adds the sidecars and takes the largest init container', () => {
  const spec = {
    containers: [container('100m', '100Mi'), { resources: {} }],
    initContainers: [container('500m', '50Mi'), { ...container('10m', '20Mi'), restartPolicy: 'Always' }],
  };
  expect(requestOf({ spec })).toEqual({ cpu: 500, memory: 120 });
});

describe('freeRoom', () => {
  it('counts the pods that run in each node, and puts the emptiest first', () => {
    const pods = [pod('a', '2Gi'), pod('b', '1Gi'), pod('b', '1Gi', 'Succeeded'), pod(undefined, '1Gi', 'Pending')];
    expect(freeRoom([node('a'), node('b')], pods)).toEqual([
      { node: 'b', cpuMillis: 1780, memoryMiB: 2269 },
      { node: 'a', cpuMillis: 1780, memoryMiB: 1245 },
    ]);
  });

  it('leaves out the nodes that take no pods', () => {
    expect(freeRoom([node('a', { unschedulable: true }), node('b', { taints: [{ effect: 'NoSchedule' }] })], [])).toEqual([]);
  });
});

it('fits needs the CPU and the memory in the same node', () => {
  const rooms = [
    { node: 'a', cpuMillis: 50, memoryMiB: 900 },
    { node: 'b', cpuMillis: 900, memoryMiB: 300 },
  ];
  expect(fits(rooms, { cpu: 150, memory: 384 })).toBe(false);
  expect(fits(rooms, { cpu: 150, memory: 300 })).toBe(true);
});
