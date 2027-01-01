// Checks, without AWS, that what up.sh deploys fits in its nodes, in the connections of the database and in the limits
// of the lab (ADR-013). It reads the real files: cluster-size.json, deploy-platform.sh, the manifests, the values of the
// services and their pools.
//   QA    normal use, hpa-load.sh and a rollout of every service, with the backup running
//   PROD  the same, every HPA at its maximum, and the drain of each node in normal use and during hpa-load.sh
// The layouts of the pods are simulated, 300 for each case and always the same ones (lib/capacity.mjs): what goes wrong
// once in thousands can be missing.
// Exit code: 0 it fits; 1 something does not fit; 2 a file is missing or cannot be read; 3 a chart could not be
// downloaded, which says nothing about the capacity.
// Usage: node scripts/academy/capacity.mjs [--connections <integration|full>]
//   --connections  prints only the connections that the profile needs at most (up.sh compares them with the database)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { connections, mib, millicores, podRequests, reserved, simulate, workloads, worstInstances } from './lib/capacity.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const VALUES = 'infra/helm/values/academy';
const HPA_LOAD = ['order-command-service']; // the only one that hpa-load.sh scales
const VCPUS_PER_NODE = 2;

// What the repository does not say, per t3.medium node of EKS. Measured in BM-35 (docs/PROGRESS.md, QA, 2026-12-11).
const ALLOCATABLE = { memory: 3293, cpu: 1930, pods: 110 };
// Requests of the EKS add-ons: vpc-cni, kube-proxy and the node part of the EBS driver in every node, and the others
const ADDONS_PER_NODE = { memory: 120, cpu: 180, pods: 3 };
const addon = (name, memory, cpu) => ({ name, memory, cpu, replicas: 2, max: 2, zone: 'none', volume: false, rolls: false, perNode: false });
const ADDONS = [addon('coredns', 70, 100), addon('ebs-csi-controller', 240, 60)];
// The services of Sprint 5 do not exist yet. An assumption, only for information: it never makes the check fail.
const PLANNED = { 'notification-service': [256, 100], 'reporting-service': [256, 100], 'ai-vision-service': [256, 100], 'n8n-orchestrator': [384, 100] };

class DownloadError extends Error {}
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
function found(match, what) {
  if (!match) throw new Error(`${what} was not found`);
  return match[1];
}

const downloads = mkdtempSync(join(tmpdir(), 'bm-capacity-'));
process.on('exit', () => rmSync(downloads, { recursive: true, force: true }));

function helmCommand(args) {
  const { status, stdout, stderr, error } = spawnSync('helm', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (error) throw new Error(`helm could not run: ${error.message}`);
  return { ok: status === 0, stdout, stderr: stderr.trim() };
}
let helm = helmCommand;
function render(release, chart, args) {
  const { ok, stdout, stderr } = helm(['template', release, chart, ...args]);
  if (!ok) throw new Error(`The chart of ${release} could not be rendered: ${stderr}`);
  return documents(stdout);
}
const documents = (text) => parseAllDocuments(text).map((document) => document.toJSON()).filter(Boolean);

/** A chart of another project, with the version of deploy-platform.sh. Both profiles use the same file. */
const downloaded = new Map();
function download(chart, version, repositories) {
  if (downloaded.has(chart)) return downloaded.get(chart);
  const folder = mkdtempSync(join(downloads, 'chart-'));
  const [repository, name] = chart.split('/');
  const source = chart.startsWith('oci://') ? [chart] : [name, '--repo', repositories[repository]];
  const { ok, stderr } = helm(['pull', ...source, '--version', version, '--destination', folder]);
  if (!ok) throw new DownloadError(`The chart ${chart} ${version} could not be downloaded: ${stderr}`);
  const file = join(folder, readdirSync(folder).find((name) => name.endsWith('.tgz')));
  downloaded.set(chart, file);
  return file;
}

/** The charts and manifests of deploy-platform.sh, in its order. */
function platformOf(profile) {
  const script = read('scripts/academy/deploy-platform.sh').replace(/^\s*#.*$/gm, '').replace(/\\\n/g, ' ');
  const variables = Object.fromEntries([...script.matchAll(/^(\w+_VERSION)="([^"]+)"/gm)].map(([, name, value]) => [name, value]));
  const repositories = Object.fromEntries([...script.matchAll(/^helm repo add (\S+) (\S+)/gm)].map(([, name, url]) => [name, url]));
  const expand = (word) => word.replaceAll('"', '').replace(/\$\{?(\w+)\}?/g, (_, name) => ({ ...variables, ROOT, VALUES, K8S: 'infra/k8s/academy' })[name] ?? 'x');
  const steps = [...script.matchAll(/^\s*helm upgrade --install (.+)$|^kubectl apply -f ("\$\{K8S\}\/\S+)$/gm)];
  if (steps.length < 9) throw new Error('The steps of deploy-platform.sh were not found');
  const result = steps.flatMap(([, install, manifest]) => {
    if (manifest) return workloads(documents(read(expand(manifest))));
    const [release, chart, ...words] = install.replace('"${KONG_ARGS[@]}"', profile === 'full' ? `-f ${VALUES}/kong-full.yaml` : '').split(/\s+/).map(expand);
    if (release === 'cluster-autoscaler' && profile !== 'full') return [];
    const args = [];
    for (let i = 0; i < words.length; i += 1) if (['-f', '-n', '--set'].includes(words[i])) args.push(words[i], words[i + 1]);
    const version = words[words.indexOf('--version') + 1];
    return workloads(render(release, words.includes('--version') ? download(chart, version, repositories) : chart, args));
  });
  const operator = /set resources deploy\/rabbitmq-cluster-operator\s+--requests=cpu=(\w+),memory=(\w+)/.exec(script);
  const cpu = found(operator, 'The requests of the RabbitMQ operator in deploy-platform.sh');
  const memory = operator[2];
  return [...ADDONS, ...result, { ...addon('rabbitmq-cluster-operator', mib(memory), millicores(cpu)), replicas: 1, max: 1 }];
}

/** The services of up.sh that have values, with the connections of each replica. */
function serviceNames() {
  const names = found(/^ALL_APPS="([^"]+)"/m.exec(read('scripts/academy/up.sh')), 'ALL_APPS in up.sh').split(',');
  return names.filter((name) => name === 'catalog-cms' || existsSync(join(ROOT, VALUES, `${name}.yaml`)));
}
function poolOf(name) {
  if (name === 'catalog-cms') return Number(found(/pool: \{[^}]*max: (\d+)/.exec(read('apps/catalog-cms/config/database.ts')), 'The pool of catalog-cms'));
  const values = parse(read(`${VALUES}/${name}.yaml`));
  if (!values.envFromSecrets?.includes(`db-${name}`)) return 0;
  const fromValues = values.env?.DB_MAX_CONNS ?? values.env?.SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE;
  if (fromValues) return Number(fromValues);
  const config = `apps/${name}/cmd/engine/config.go`;
  if (existsSync(join(ROOT, config))) return Number(found(/"DB_MAX_CONNS", (\d+)/.exec(read(config)), `The pool of ${name}`));
  const size = parse(read(`apps/${name}/src/main/resources/application.yml`)).spring?.datasource?.hikari?.['maximum-pool-size'];
  return Number(found(/^(\d+)$/.exec(size), `The pool of ${name}`));
}
function servicesOf(profile) {
  return serviceNames().flatMap((name) => {
    const image = ['--set', `image.repository=${name}`, '--set-string', 'image.tag=x'];
    const manifests = name === 'catalog-cms'
      ? render(name, 'infra/helm/catalog-cms', [...image, '--set-string', 'demoTenantId=x'])
      : render(name, 'infra/helm/bm-service', ['-f', `${VALUES}/${name}.yaml`, ...(profile === 'full' ? ['-f', `${VALUES}/profile-full.yaml`] : []), ...image]);
    return workloads(manifests).map((workload) => ({ ...workload, pool: poolOf(name) }));
  });
}

const percent = (part) => `${(100 * part).toFixed(0)} %`;
const rate = ({ pending, tries }) => (pending === 0 ? 'fits' : `Pending in ${pending} of ${tries}`);
const worst = ({ names }) => Object.entries(names).sort(([, a], [, b]) => b - a).slice(0, 4).map(([name]) => name).join(', ');

function check(profile, size) {
  const problems = [];
  const print = (...columns) => console.log(`  ${columns[0].padEnd(42)}${columns.slice(1).join('  ')}`);
  const nodes = size.nodes[profile];
  const platform = platformOf(profile);
  const services = servicesOf(profile);
  const daemons = [...platform, ...services].filter(({ perNode }) => perNode)
    .reduce((sum, { memory, cpu }) => ({ memory: sum.memory + memory, cpu: sum.cpu + cpu, pods: sum.pods + 1 }), ADDONS_PER_NODE);
  const cluster = { nodes: nodes.desired, allocatable: ALLOCATABLE, daemons };
  const pods = { cluster, platform: platform.filter(({ perNode }) => !perNode), services };
  const backup = { name: 'backup', zone: 'none', ...podRequests(documents(read('infra/k8s/academy/backup-cronjob.yaml')).find(({ kind }) => kind === 'CronJob').spec.jobTemplate.spec.template.spec) };

  console.log(`\n${profile === 'full' ? 'PROD' : 'QA'}: ${nodes.desired} nodes (at most ${nodes.max})`);
  const cases = [['Normal use', {}], ['hpa-load.sh', { hpa: HPA_LOAD }], ['Rollout of every service, with the backup', { step: 'rollout', extra: [backup] }]];
  if (profile === 'full') {
    cases.push(['Every HPA at its maximum', { hpa: 'all' }], ['Drain of a node, normal use', { step: 'drain' }],
      ['Drain of a node, hpa-load.sh', { step: 'drain', hpa: HPA_LOAD }], ['Drain of a node, every HPA at its maximum *', { step: 'drain', hpa: 'all' }]);
  }
  for (const [name, options] of cases) {
    const use = reserved({ ...pods, ...options });
    const result = simulate({ ...pods, ...options });
    print(name, `${use.memory.toFixed(0)} MiB ${percent(use.memoryPart)}`, `CPU ${percent(use.cpuPart)}`, `${use.pods} pods`, rate(result), worst(result));
    if (result.pending > 0 && !name.endsWith('*')) problems.push(`${profile}: ${name}: ${rate(result)} (${worst(result)})`);
  }
  const planned = Object.entries(PLANNED).filter(([name]) => !services.some((service) => service.name === name))
    .map(([name, [memory, cpu]]) => ({ ...services.find((service) => service.name === 'payment-service'), name, memory, cpu, ...(name.startsWith('n8n') && { replicas: 1, max: 1, zone: 'none' }) }));
  if (planned.length > 0) {
    const later = { ...pods, services: [...services, ...planned] };
    for (const [name, options] of [cases[0], cases[1], cases[2], ...(profile === 'full' ? [cases[4]] : [])]) {
      print(`With Sprint 5, assumed: ${name.split(',')[0]} *`, percent(reserved({ ...later, ...options }).memoryPart), rate(simulate({ ...later, ...options })));
    }
  }

  const usable = size.database.maxConnections - size.database.reservedConnections;
  for (const [name, hpa] of [['normal use', []], ['hpa-load.sh', HPA_LOAD], ['every HPA at its maximum', 'all']]) {
    if (profile !== 'full' && hpa === 'all') continue;
    const { steady, rollout, others, total } = connections(services, hpa);
    print(`Connections, ${name}`, `${steady} + ${rollout} of a rollout + ${others} others = ${total} of ${usable}`);
    if (total > usable) problems.push(`${profile}: connections, ${name}: ${total} of ${usable}`);
  }

  const strategy = /update_strategy\s*=\s*"(\w+)"/.exec(read('infra/terraform/envs/academy-ephemeral/eks.tf'))?.[1] ?? 'DEFAULT';
  const instances = worstInstances(nodes.max, strategy);
  print('EC2 instances at the worst moment', `${instances} of ${size.lab.instances}, ${instances * VCPUS_PER_NODE} vCPU of ${size.lab.vcpus} (updates: ${strategy})`);
  if (instances > size.lab.instances) problems.push(`${profile}: ${instances} instances, and the lab allows ${size.lab.instances}`);
  if (instances * VCPUS_PER_NODE > size.lab.vcpus) problems.push(`${profile}: ${instances * VCPUS_PER_NODE} vCPU, and the lab allows ${size.lab.vcpus}`);
  return problems;
}

/** Without Helm: the replicas are the ones of the values. */
function connectionsNeeded(profile) {
  const overlay = profile === 'full' ? parse(read(`${VALUES}/profile-full.yaml`)) : {};
  const services = serviceNames().map((name) => {
    if (name === 'catalog-cms') return { name, replicas: 1, max: 1, pool: poolOf(name), rolls: false };
    const values = parse(read(`${VALUES}/${name}.yaml`));
    const hpa = { ...values.hpa, ...overlay.hpa };
    const fixed = overlay.replicas ?? values.replicas ?? 1;
    return { name, replicas: hpa.enabled ? hpa.minReplicas : fixed, max: hpa.enabled ? hpa.maxReplicas : fixed, pool: poolOf(name), rolls: true };
  });
  return connections(services, profile === 'full' ? 'all' : HPA_LOAD).total;
}

/** Gives the exit code. runHelm: for the tests. */
export function main([option, profile, ...rest], runHelm = helmCommand) {
  helm = runHelm;
  downloaded.clear();
  try {
    const size = JSON.parse(read('scripts/academy/cluster-size.json'));
    if (option === '--connections' && size.nodes[profile] && rest.length === 0) {
      console.log(String(connectionsNeeded(profile))); // up.sh reads it, and a number can be printed in colour
    } else if (option === undefined) {
      const problems = Object.keys(size.nodes).flatMap((name) => check(name, size));
      console.log('\n  * Only for information\n');
      if (problems.length > 0) {
        console.error(`DOES NOT FIT:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
        return 1;
      }
      console.log('[OK] Everything fits.');
    } else {
      throw new Error('Usage: node scripts/academy/capacity.mjs [--connections <integration|full>]');
    }
    return 0;
  } catch (error) {
    if (error instanceof DownloadError) {
      console.error(`NOT CHECKED, a download failed. This says nothing about the capacity.\n  ${error.message}`);
      return 3;
    }
    console.error(`ERROR: ${error.message}`);
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
