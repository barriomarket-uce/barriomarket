// For the tests of up.sh: the real scripts, with a cluster, a database and an AWS account that are files in a temporary
// folder. The commands of the tools are the real ones of the scripts; only the tools are replaced.
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { after } from 'node:test';

const base = mkdtempSync(join(tmpdir(), 'bm-up-'));
after(() => rmSync(base, { recursive: true, force: true }));
const posix = (path) => path.replaceAll('\\', '/');

// --- The tools -----------------------------------------------------------------------------------------------------
const tools = join(base, 'bin');
mkdirSync(tools);
function tool(name, body) {
  writeFileSync(join(tools, `${name}.cjs`), body);
  writeFileSync(join(tools, name), `#!/usr/bin/env bash\nexec "${posix(process.execPath)}" "${posix(join(tools, `${name}.cjs`))}" "$@"\n`);
  chmodSync(join(tools, name), 0o755);
}

/** Secrets are files of one JSON object. The Job of the SQL gives each role its password, as the real one does. */
tool('kubectl', `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const line = args.join(' ');
const state = process.env.FAKE_STATE;
const secrets = path.join(state, 'secrets');
if (process.env.FAKE_KUBECTL_FAILS && new RegExp(process.env.FAKE_KUBECTL_FAILS).test(line)) {
  console.error('Unable to connect to the server: net/http: TLS handshake timeout');
  process.exit(1);
}
const namespace = args[args.indexOf('-n') + 1];
const file = (ns, name) => path.join(secrets, ns + '.' + name);
const jobLog = path.join(state, 'job.log');
if (/get secret /.test(line)) {
  const name = args[args.indexOf('secret') + 1];
  if (!fs.existsSync(file(namespace, name))) {
    if (args.includes('--ignore-not-found')) process.exit(0);
    console.error('Error from server (NotFound): secrets "' + name + '" not found');
    process.exit(1);
  }
  const key = /jsonpath=\\{\\.data\\.(.+)\\}/.exec(line)[1];
  const value = JSON.parse(fs.readFileSync(file(namespace, name), 'utf8'))[key];
  if (value !== undefined) process.stdout.write(Buffer.from(value).toString('base64'));
} else if (/create secret generic /.test(line)) {
  const name = args[args.indexOf('generic') + 1];
  const data = Object.fromEntries(args.filter((a) => a.startsWith('--from-literal=')).map((a) => {
    const [, key, value] = /^--from-literal=([^=]+)=(.*)$/.exec(a);
    return [key, value];
  }));
  process.stdout.write('SECRET ' + JSON.stringify({ namespace, name, data }));
} else if (/create configmap bm-db-init-sql /.test(line)) {
  process.stdout.write('SQL ' + fs.readFileSync('bm-schemas.sql', 'utf8'));
} else if (/^apply -f -$/.test(line)) {
  const input = fs.readFileSync(0, 'utf8');
  if (input.startsWith('SECRET ')) {
    const { namespace: ns, name, data } = JSON.parse(input.slice(7));
    fs.writeFileSync(file(ns, name), JSON.stringify(data));
  } else if (input.startsWith('SQL ')) {
    fs.writeFileSync(path.join(state, 'sql'), input.slice(4));
  } else if (input.includes('name: bm-db-init\\n')) {
    const passwords = JSON.parse(fs.readFileSync(file('bm-apps', 'bm-db-init'), 'utf8'));
    const given = Object.fromEntries([...input.matchAll(/-v (pw_\\w+)="\\$(\\w+)"/g)].map(([, v, env]) => [v, passwords[env]]));
    const sql = fs.readFileSync(path.join(state, 'sql'), 'utf8');
    const roles = [...sql.matchAll(/'(svc_\\w+)', *:'(pw_\\w+)'/g)].map(([, role, v]) => [role, v]);
    const all = [...roles, ['svc_backup', /svc_backup WITH PASSWORD :'(\\w+)'/.exec(sql)[1]]];
    for (const [role, v] of all) if (!given[v]) throw new Error('no password for ' + role);
    fs.writeFileSync(path.join(state, 'database.json'), JSON.stringify(Object.fromEntries(all.map(([role, v]) => [role, given[v]]))));
    fs.writeFileSync(jobLog, 'max_connections=' + (process.env.FAKE_MAX_CONNECTIONS || 79) + '\\n schema | owner\\n(' + roles.length + ' rows)\\n');
  }
} else if (/get job bm-db-init .*succeeded/.test(line)) {
  process.stdout.write('1');
} else if (/logs job\\/bm-db-init/.test(line)) {
  process.stdout.write(fs.readFileSync(jobLog, 'utf8'));
} else if (/delete secret /.test(line)) {
  fs.rmSync(file(namespace, args[args.indexOf('secret') + 1]), { force: true });
} else if (/get nodes -o jsonpath=.*providerID/.test(line)) {
  console.log(Array.from({ length: 7 }, (_, i) => 'node-' + i + '|aws:///us-east-1a/i-' + i + '|True').join('\\n'));
} else if (/get nodes -o jsonpath/.test(line)) {
  console.log('3373000Ki 1930m 110');
} else if (/config current-context/.test(line)) {
  console.log('bm-academy');
}
`);

/** A service starts again, with the passwords of its Secrets, only when its arguments changed. */
tool('helm', `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === 'version') process.stdout.write('v4.0.0');
if (args[0] !== 'upgrade') process.exit(0);
const state = process.env.FAKE_STATE;
const [, , name] = args;
const secret = (ns, n) => {
  const f = path.join(state, 'secrets', ns + '.' + n);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
};
if (name === 'monitoring') {
  const password = args.find((a) => a.startsWith('grafana.adminPassword=')).split('=')[1];
  fs.writeFileSync(path.join(state, 'secrets', 'bm-observability.monitoring-grafana'), JSON.stringify({ 'admin-password': password }));
}
const pod = path.join(state, 'pods', name);
const release = args.join(' ');
if (args.includes('bm-apps') && !(fs.existsSync(pod) && JSON.parse(fs.readFileSync(pod, 'utf8')).release === release)) {
  // Strapi uses the role of catalog-service
  const database = name === 'catalog-cms' ? 'catalog-service' : name;
  fs.writeFileSync(pod, JSON.stringify({
    release, database: secret('bm-apps', 'db-' + database), mqtt: secret('bm-apps', 'mqtt-' + name),
    link: secret('bm-apps', 'catalog-link'), cms: secret('bm-apps', 'catalog-cms'),
  }));
}
`);

tool('aws', `
const line = process.argv.slice(2).join(' ');
if (line.startsWith('sts ')) console.log('000000000000');
if (line.startsWith('eks describe-cluster-versions')) console.log('1.37');
if (line.startsWith('ssm get-parameter')) console.log('seed-password');
const { clusters, instances } = JSON.parse(process.env.FAKE_EC2 || '{"clusters":[],"instances":[]}');
if (line.startsWith('eks list-clusters')) console.log(clusters.join('\\t'));
if (/^ec2 describe-instances .*InstanceId/.test(line)) {
  for (let i = 0; i < 7; i++) console.log('i-' + i + '\\trunning\\t2027-01-02T00:00:00+00:00');
} else if (line.startsWith('ec2 describe-instances')) {
  if (!instances) {
    console.error('An error occurred (RequestLimitExceeded) when calling the DescribeInstances operation');
    process.exit(254);
  }
  // Filters with AND, and the values of each one with OR
  const filters = [...line.matchAll(/Name=(\\S+),Values=(\\S+)/g)].map(([, name, values]) => [name, values.split(',')]);
  const value = { 'instance-state-name': (i) => i.state, 'tag:eks:cluster-name': (i) => i.cluster };
  console.log(String(instances.filter((i) => filters.every(([name, values]) => values.includes(value[name](i)))).length)); // a number is printed in colour under Nx
}
`);
tool('terraform', `
const [command, , output] = process.argv.slice(2);
require('node:fs').appendFileSync(process.env.FAKE_STATE + '/terraform.log', command + '\\n');
if (command === 'output') process.stdout.write(output === 'rds_admin_password' ? 'rds-admin-password' : 'fake-' + output);
`);

// --- The account ---------------------------------------------------------------------------------------------------
/** A copy of the scripts, because up.sh writes next to Terraform, with its own cluster. */
export function academy() {
  const root = mkdtempSync(join(base, 'repo-'));
  for (const path of ['scripts/academy', 'infra/sql', 'infra/helm/bm-service/Chart.yaml', 'infra/helm/values/academy']) {
    cpSync(path, join(root, path), { recursive: true });
  }
  for (const path of ['infra/terraform/envs/academy-ephemeral', 'infra/terraform/envs/academy-persistent', 'infra/kong', 'state/secrets', 'state/pods', 'home']) {
    mkdirSync(join(root, path), { recursive: true });
  }
  // capacity.mjs reads the pools of the services
  for (const path of globSync(['apps/*/src/main/resources/application.yml', 'apps/fleet-dispatch-engine/cmd/engine/config.go', 'apps/catalog-cms/config/database.ts'])) {
    cpSync(path, join(root, path));
  }
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(resolve('node_modules/yaml'), join(root, 'node_modules/yaml'), 'junction');
  // They call Cognito and read the configuration of Kong
  writeFileSync(join(root, 'scripts/academy/cognito-access-key.mjs'), '');
  writeFileSync(join(root, 'infra/kong/gateway-plugins.mjs'), '');
  const state = join(root, 'state');
  const read = (path) => JSON.parse(readFileSync(join(state, path), 'utf8'));
  return {
    /** failing: the kubectl commands that fail. cloud: the variables of the other tools. */
    run(args = [], failing = '', cloud = {}) {
      const env = {
        ...process.env, HOME: posix(join(root, 'home')), PATH: [tools, dirname(process.execPath), process.env.PATH].join(delimiter),
        FAKE_STATE: posix(state), FAKE_KUBECTL_FAILS: failing, ...cloud,
      };
      delete env.BM_ACADEMY_STATE_DIR;
      delete env.BM_ACADEMY_CAP_USD;
      const { status, stdout, stderr } = spawnSync('bash', [posix(join(root, 'scripts/academy/up.sh')), '--tag', 'test', ...args], { env, encoding: 'utf8' });
      return { status, stderr, output: stdout + stderr };
    },
    terraform: () => (existsSync(join(state, 'terraform.log')) ? readFileSync(join(state, 'terraform.log'), 'utf8').split('\n') : []),
    costSession: () => existsSync(join(root, 'home/.bm-academy/current')),
    secret: (name, namespace = 'bm-apps') => read(`secrets/${namespace}.${name}`),
    secrets: () => Object.fromEntries(readdirSync(join(state, 'secrets')).sort().map((name) => [name, read(`secrets/${name}`)])),
    deleteSecret: (name) => rmSync(join(state, 'secrets', `bm-apps.${name}`)),
    database: () => (existsSync(join(state, 'database.json')) ? read('database.json') : undefined),
    pods: () => Object.fromEntries(readdirSync(join(state, 'pods')).map((name) => [name, read(`pods/${name}`)])),
  };
}
