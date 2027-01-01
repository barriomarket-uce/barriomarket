import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
// eslint-disable-next-line @nx/enforce-module-boundaries -- the command of this library is outside its folder
import { main } from '../capacity.mjs';
import { connections, mib, millicores, podRequests, reserved, simulate, workloads, worstInstances } from './capacity.mjs';

const pod = (name, memory, extra = {}) => ({ name, memory, cpu: 50, replicas: 1, max: 1, zone: 'none', volume: false, rolls: true, ...extra });
const cluster = (nodes) => ({ nodes, allocatable: { memory: 3293, cpu: 1930, pods: 110 }, daemons: { memory: 152, cpu: 200, pods: 4 } });
const names = ({ names: found }) => Object.keys(found).sort();
const java = { replicas: 2, max: 3, zone: 'required', cpu: 150 };
const go = { ...java, cpu: 100 };
/** What was deployed in the PROD cycle of BM-51, with its 4 nodes. */
const BM51 = {
  cluster: cluster(4), step: 'drain',
  platform: [pod('kafka', 768, { volume: true, cpu: 250 }), pod('strimzi', 256), pod('entity-operator', 192), pod('rabbitmq-operator', 128),
    pod('rabbitmq', 512, { volume: true, cpu: 200 }), pod('mosquitto', 32), pod('redis', 300), pod('apicurio', 320), pod('kong', 320, java),
    pod('prometheus', 512, { cpu: 200 }), pod('grafana', 512), pod('prometheus-operator', 128), pod('kube-state-metrics', 64),
    pod('metrics-server', 200), pod('coredns', 70, { replicas: 2, max: 2 }), pod('ebs-csi', 240, { replicas: 2, max: 2 }), pod('autoscaler', 128)],
  services: [pod('auth-tenant-service', 384, java), pod('order-command-service', 384, java), pod('order-query-service', 384, java),
    pod('fleet-dispatch-engine', 64, go), pod('tracking-service', 64, go), pod('web', 32, { ...go, max: 2 })],
};

test('amounts of memory and CPU', () => {
  assert.deepEqual([mib('1Gi'), mib('384Mi'), mib('2048Ki'), mib(1048576), mib(undefined)], [1024, 384, 2, 1, 0]);
  assert.deepEqual([millicores('150m'), millicores('0.5'), millicores(2), millicores(undefined)], [150, 500, 2000, 0]);
  assert.throws(() => mib('1G'), /1G/);
});

test('a pod reserves its containers together, or its largest init container', () => {
  const container = (memory, cpu) => ({ resources: { requests: { memory, cpu } } });
  assert.deepEqual(podRequests({ containers: [container('64Mi', '50m'), container('256Mi', '100m')], initContainers: [container('128Mi', '200m')] }), { memory: 320, cpu: 200 });
  assert.deepEqual(podRequests({ containers: [{}] }), { memory: 0, cpu: 0 });
});

test('replicas come from the HPA, and the volume and the zone rule from the pod', () => {
  const spec = { containers: [{ resources: { requests: { memory: '384Mi', cpu: '150m' } } }],
    topologySpreadConstraints: [{ topologyKey: 'topology.kubernetes.io/zone', whenUnsatisfiable: 'DoNotSchedule' }] };
  const [service, editor] = workloads([
    { kind: 'Deployment', metadata: { name: 'a' }, spec: { template: { spec } } },
    { kind: 'Deployment', metadata: { name: 'b' }, spec: { replicas: 1, strategy: { type: 'Recreate' }, template: { spec: { containers: [], volumes: [{ persistentVolumeClaim: {} }] } } } },
    { kind: 'HorizontalPodAutoscaler', spec: { scaleTargetRef: { name: 'a' }, minReplicas: 2, maxReplicas: 3 } },
    { kind: 'Service', metadata: { name: 'a' } },
  ]);
  assert.deepEqual([service.replicas, service.max, service.zone, service.rolls, service.volume], [2, 3, 'required', true, false]);
  assert.deepEqual([editor.replicas, editor.max, editor.zone, editor.rolls, editor.volume], [1, 1, 'none', false, true]);
});

test('what fits, and what does not although the total would', () => {
  const services = [pod('small', 300, { replicas: 4, max: 4 })];
  assert.equal(simulate({ cluster: cluster(2), platform: [], services }).pending, 0);
  // 3 x 2,000 MiB in two nodes of 3,141: each node has room for one
  const large = { cluster: cluster(2), platform: [], services: [pod('large', 2000, { replicas: 3, max: 3 })] };
  const result = simulate(large);
  assert.equal(result.pending, result.tries);
  assert.ok(reserved(large).memoryPart < 1);
});

test('the same files always give the same result', () => {
  const input = { ...BM51, cluster: cluster(5) };
  const first = simulate(input);
  assert.ok(first.pending > 0 && first.pending < first.tries, 'a case that depends on the layout');
  assert.deepEqual(simulate(input), first);
  assert.notDeepEqual(simulate({ ...input, seed: 65 }), first);
});

test('a pod with a volume cannot leave its zone', () => {
  // Two nodes, one per zone: after the drain only the other zone is left
  const step = { cluster: cluster(2), step: 'drain', platform: [] };
  assert.deepEqual(names(simulate({ ...step, services: [pod('disk', 300, { volume: true })] })), ['disk']);
  assert.deepEqual(names(simulate({ ...step, services: [pod('no-disk', 300)] })), []);
});

test('the required zone rule leaves a replica Pending, and the preferred one does not', () => {
  const drain = (zone) => simulate({ cluster: cluster(2), step: 'drain', platform: [], services: [pod('service', 300, { replicas: 2, max: 2, zone })] });
  assert.equal(drain('required').pending, drain('required').tries);
  assert.equal(drain('preferred').pending, 0);
});

test('a rollout needs room for one more pod', () => {
  const rollout = (memory) => simulate({ cluster: cluster(1), step: 'rollout', platform: [], services: [pod('service', memory)] }).pending;
  assert.equal(rollout(1500), 0);
  assert.ok(rollout(1600) > 0);
});

test('the PROD cycle of BM-51: with 4 nodes, a drain leaves auth-tenant-service or RabbitMQ Pending', () => {
  const four = simulate(BM51);
  assert.ok(four.names['auth-tenant-service'] > 0);
  assert.ok(four.names.rabbitmq > 0);
  assert.equal(simulate({ ...BM51, cluster: cluster(6) }).pending, 0);
});

test('connections: every replica, one more of the largest pool, and the others', () => {
  const services = [{ name: 'a', replicas: 2, max: 3, pool: 5, rolls: true }, { name: 'b', replicas: 2, max: 3, pool: 3, rolls: true },
    { name: 'editor', replicas: 1, max: 1, pool: 7, rolls: false }];
  assert.deepEqual(connections(services), { steady: 23, rollout: 5, others: 3, total: 31 });
  assert.equal(connections(services, ['b']).steady, 26);
  assert.equal(connections(services, 'all').steady, 31);
});

test('instances at the worst moment', () => {
  assert.deepEqual([worstInstances(7, 'MINIMAL'), worstInstances(7, 'DEFAULT')], [8, 11]);
});

// --- The command, with the files of the repository and a Helm that does not use the network ---
function run(answers, args = []) {
  const lines = [];
  const { log, error } = console;
  console.log = (line) => lines.push(line);
  console.error = (line) => lines.push(line);
  try {
    return { code: main(args, answers), output: lines.join('\n') };
  } finally {
    Object.assign(console, { log, error });
  }
}
const manifest = (memory) => ({ ok: true, stderr: '', stdout: JSON.stringify({ kind: 'Deployment', metadata: { name: 'x' },
  spec: { template: { spec: { containers: [{ resources: { requests: { memory } } }] } } } }) });
/** pull leaves a file in the folder of --destination. */
const pulled = (args) => {
  writeFileSync(join(args[args.indexOf('--destination') + 1], 'chart.tgz'), '');
  return { ok: true, stdout: '', stderr: '' };
};
const online = (memory) => (args) => (args[0] === 'pull' ? pulled(args) : manifest(memory));

test('a chart that cannot be downloaded is not "it does not fit"', () => {
  const { code, output } = run(([command]) => (command === 'pull' ? { ok: false, stdout: '', stderr: 'dial tcp: no such host' } : manifest('1Mi')));
  assert.equal(code, 3);
  assert.match(output, /NOT CHECKED, a download failed.*\n.*could not be downloaded: dial tcp/);
  assert.doesNotMatch(output, /DOES NOT FIT/);
});

test('a chart that cannot be rendered is another error', () => {
  const { code, output } = run((args) => (args[0] === 'pull' ? pulled(args) : { ok: false, stdout: '', stderr: 'bad values' }));
  assert.equal(code, 2);
  assert.match(output, /could not be rendered: bad values/);
});

test('something too large ends with 1 and says what', () => {
  const { code, output } = run(online('3000Mi'));
  assert.equal(code, 1);
  assert.match(output, /DOES NOT FIT:\n {2}- integration: Normal use: Pending/);
});

test('--connections prints one number, and an unknown option is an error', () => {
  const offline = () => assert.fail('it must not need Helm');
  const [qa, prod] = ['integration', 'full'].map((profile) => run(offline, ['--connections', profile]));
  assert.deepEqual([qa.code, prod.code], [0, 0]);
  assert.match(qa.output, /^\d+$/);
  assert.ok(Number(prod.output) > Number(qa.output));
  assert.equal(run(offline, ['--connections', 'prod']).code, 2);
});
