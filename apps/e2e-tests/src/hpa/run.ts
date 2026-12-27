// HPA test (REQ-22, BM-49), run by scripts/academy/hpa-load.sh, which checks the cluster first: infra/k6/hpa-load.js
// writes orders until order-command-service has one more replica, and this follows its HPA every 5 s. The load ends
// a minute after the new replica is ready, or after its 8 minutes. LIMITS of evaluate.ts decide.
// Environment: PROFILE, RATE (writes/s), GATEWAY (tunnel or balancer), KUBE_CONTEXT, REPORT_DIR, RUN_ID and what
// infra/k6/hpa-load.js reads.
// Exit code: 0 passed, 1 failed, 2 not valid (the port-forward failed: run it again).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { required } from '../lib/gateway-session.js';
import { kubectl } from '../lib/kube.js';
import { evaluate, type HpaSample, type LoadSummary } from './evaluate.js';
import { fits, freeRoom, requestOf, type NodeItem, type PodSpec } from './room.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SERVICE = 'order-command-service';
const NAMESPACE = 'bm-apps';
const SAMPLE_MS = 5000;
const IDLE_SAMPLES = 4;
const AFTER_READY_MS = 60_000;
/** Local address of the k6 REST API, only to stop the load. */
const K6_API = 'localhost:16565';

interface Hpa {
  spec: { minReplicas: number; metrics: { resource: { target: { averageUtilization: number } } }[] };
  status: { desiredReplicas: number; currentMetrics?: { resource?: { current: { averageUtilization?: number } } }[] };
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const log = (text: string) => console.log(`[hpa] ${text}`);
const get = async <T>(...args: string[]) => JSON.parse(await kubectl('get', ...args, '-o', 'json')) as T;

async function sample(startedAt: number | undefined): Promise<HpaSample> {
  const [hpa, deployment] = await Promise.all([
    get<Hpa>('-n', NAMESPACE, 'hpa', SERVICE),
    get<{ status: { readyReplicas?: number } }>('-n', NAMESPACE, 'deployment', SERVICE),
  ]);
  const now = new Date();
  const result = {
    at: startedAt === undefined ? -1 : now.getTime() - startedAt,
    clock: now.toTimeString().slice(0, 8),
    cpu: hpa.status.currentMetrics?.[0]?.resource?.current.averageUtilization,
    desired: hpa.status.desiredReplicas,
    ready: deployment.status.readyReplicas ?? 0,
  };
  log(`${result.clock}  CPU ${result.cpu ?? '—'} %  desired ${result.desired}  ready ${result.ready}`);
  return result;
}

/** In QA there is no Cluster Autoscaler: without room, the new pod would stay Pending. */
async function checkRoom(profile: string): Promise<void> {
  const [nodes, pods, deployment] = await Promise.all([
    get<{ items: NodeItem[] }>('nodes'),
    get<{ items: PodSpec[] }>('pods', '-A'),
    get<{ spec: { template: PodSpec } }>('-n', NAMESPACE, 'deployment', SERVICE),
  ]);
  const request = requestOf(deployment.spec.template);
  const rooms = freeRoom(nodes.items, pods.items);
  log(`The new pod asks for ${request.cpu}m and ${request.memory} MiB. Free: ${rooms.map(({ node, cpuMillis, memoryMiB }) => `${node} ${cpuMillis}m / ${memoryMiB} MiB`).join(', ')}`);
  if (fits(rooms, request)) return;
  if (profile !== 'full') throw new Error('No node has room for another pod. Nothing was changed.');
  log('No node has room: the Cluster Autoscaler has to add one, which takes about two minutes.');
}

async function main(): Promise<number> {
  const profile = required('PROFILE');
  const rate = Number(required('RATE'));
  const directory = required('REPORT_DIR');
  const summaryPath = join(directory, 'hpa-load-summary.json').replaceAll('\\', '/');
  await checkRoom(profile);
  const { spec } = await get<Hpa>('-n', NAMESPACE, 'hpa', SERVICE);
  const target = spec.metrics[0]?.resource.target.averageUtilization ?? 0;

  const samples: HpaSample[] = [];
  for (let i = 0; i < IDLE_SAMPLES; i += 1) {
    samples.push(await sample(undefined));
    await sleep(SAMPLE_MS);
  }

  log(`Load of ${rate} writes/s`);
  const startedAt = Date.now();
  const k6 = spawn('k6', ['run', '--quiet', '--address', K6_API, '-e', `RATE=${rate}`, '-e', `K6_SUMMARY_PATH=${summaryPath}`, 'infra/k6/hpa-load.js'], {
    cwd: ROOT,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  let isRunning = true;
  const ended = new Promise<void>((done, reject) => {
    k6.on('exit', () => {
      isRunning = false;
      done();
    });
    k6.on('error', reject);
  });
  let readyAt: number | undefined;
  try {
    while (isRunning) {
      const next = await sample(startedAt);
      samples.push(next);
      if (next.ready > spec.minReplicas) readyAt ??= next.at;
      if (readyAt !== undefined && next.at - readyAt >= AFTER_READY_MS) {
        log('The new replica has been ready for a minute: stopping the load');
        const response = await fetch(`http://${K6_API}/v1/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: { type: 'status', id: 'default', attributes: { stopped: true } } }),
        });
        if (!response.ok) throw new Error(`k6 did not stop: ${response.status}`);
        break;
      }
      await Promise.race([sleep(SAMPLE_MS), ended]);
    }
    await ended;
  } finally {
    if (isRunning) k6.kill();
  }
  if (!existsSync(summaryPath)) throw new Error('k6 did not write its summary');

  const load = JSON.parse(readFileSync(summaryPath, 'utf8')) as LoadSummary;
  const verdict = evaluate({ service: SERVICE, target, minimum: spec.minReplicas, rate, samples, load, tunnel: required('GATEWAY') === 'tunnel' });
  console.log(`\n${verdict.markdown}`);
  writeFileSync(join(directory, 'hpa-load.md'), `${verdict.markdown}\n`);
  writeFileSync(join(directory, 'hpa-load.json'), JSON.stringify({ profile, rate, outcome: verdict.outcome, problems: verdict.problems, load, samples }, null, 2));
  return { passed: 0, failed: 1, invalid: 2 }[verdict.outcome];
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
