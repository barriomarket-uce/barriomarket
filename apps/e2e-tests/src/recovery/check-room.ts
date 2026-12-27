// Checks that the second replica of Kong fits (BM-50), run by scripts/academy/gateway-balancer.sh before it changes
// anything. The replicas go one to each zone, and the rollout adds a pod before it removes the old one: every zone needs
// room for one more. QA has no Cluster Autoscaler, so without room the pod would stay Pending.
// Environment: KUBE_CONTEXT. Exit code: 0 it fits, 1 it does not.
import { getJson } from '../lib/kube.js';
import { freeRoom, requestOf, zonesWithoutRoom, type NodeItem, type PodSpec } from '../lib/room.js';

async function main(): Promise<number> {
  const [nodes, pods, deployment] = await Promise.all([
    getJson<{ items: NodeItem[] }>('nodes'),
    getJson<{ items: PodSpec[] }>('pods', '-A'),
    getJson<{ spec: { template: PodSpec } }>('-n', 'bm-edge', 'deployment', 'kong-kong'),
  ]);
  const request = requestOf(deployment.spec.template);
  const rooms = freeRoom(nodes.items, pods.items);
  console.log(`[room] Kong asks for ${request.cpu}m and ${request.memory} MiB. Free:`);
  for (const { node, zone, cpuMillis, memoryMiB } of rooms) console.log(`[room]   ${node} (${zone}): ${cpuMillis}m / ${memoryMiB} MiB`);
  const zones = new Set(rooms.map(({ zone }) => zone));
  if (zones.size < 2) {
    console.error('The nodes are in one zone: the second replica would stay Pending.');
    return 1;
  }
  const without = zonesWithoutRoom(rooms, request);
  if (without.length > 0) console.error(`Without room for another pod of Kong: ${without.join(', ')}.`);
  return without.length > 0 ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
