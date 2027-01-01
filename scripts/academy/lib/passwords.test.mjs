// up.sh can run again on the same cluster, and Helm restarts only the services that change. This runs the real up.sh and
// deploy-platform.sh against a cluster, a database and an AWS account that are files in a temporary folder, and checks
// that every running service still holds the password that the database (or its broker) has.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, test } from 'node:test';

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
    fs.writeFileSync(jobLog, ' schema | owner\\n(' + roles.length + ' rows)\\n');
  }
} else if (/get job bm-db-init .*succeeded/.test(line)) {
  process.stdout.write('1');
} else if (/logs job\\/bm-db-init/.test(line)) {
  process.stdout.write(fs.readFileSync(jobLog, 'utf8'));
} else if (/delete secret /.test(line)) {
  fs.rmSync(file(namespace, args[args.indexOf('secret') + 1]), { force: true });
} else if (/get nodes --no-headers/.test(line)) {
  console.log('a Ready\\nb Ready\\nc Ready');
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
`);
tool('terraform', `
const [command, , output] = process.argv.slice(2);
if (command === 'output') process.stdout.write(output === 'rds_admin_password' ? 'rds-admin-password' : 'fake-' + output);
`);

// --- The account ---------------------------------------------------------------------------------------------------
/** A copy of the scripts, because up.sh writes next to Terraform, with its own cluster. */
function academy() {
  const root = mkdtempSync(join(base, 'repo-'));
  for (const path of ['scripts/academy', 'infra/sql', 'infra/helm/bm-service/Chart.yaml', 'infra/helm/values/academy']) {
    cpSync(path, join(root, path), { recursive: true });
  }
  for (const path of ['infra/terraform/envs/academy-ephemeral', 'infra/terraform/envs/academy-persistent', 'infra/kong', 'state/secrets', 'state/pods', 'home']) {
    mkdirSync(join(root, path), { recursive: true });
  }
  // They call Cognito and read the configuration of Kong
  writeFileSync(join(root, 'scripts/academy/cognito-access-key.mjs'), '');
  writeFileSync(join(root, 'infra/kong/gateway-plugins.mjs'), '');
  const state = join(root, 'state');
  const read = (path) => JSON.parse(readFileSync(join(state, path), 'utf8'));
  return {
    run(args = [], failing = '') {
      const env = {
        ...process.env, HOME: posix(join(root, 'home')), PATH: [tools, dirname(process.execPath), process.env.PATH].join(delimiter),
        FAKE_STATE: posix(state), FAKE_KUBECTL_FAILS: failing,
      };
      delete env.BM_ACADEMY_STATE_DIR;
      delete env.BM_ACADEMY_CAP_USD;
      const { status, stdout, stderr } = spawnSync('bash', [posix(join(root, 'scripts/academy/up.sh')), '--tag', 'test', ...args], { env, encoding: 'utf8' });
      return { status, stderr, output: stdout + stderr };
    },
    secret: (name, namespace = 'bm-apps') => read(`secrets/${namespace}.${name}`),
    secrets: () => Object.fromEntries(readdirSync(join(state, 'secrets')).sort().map((name) => [name, read(`secrets/${name}`)])),
    deleteSecret: (name) => rmSync(join(state, 'secrets', `bm-apps.${name}`)),
    database: () => (existsSync(join(state, 'database.json')) ? read('database.json') : undefined),
    pods: () => Object.fromEntries(readdirSync(join(state, 'pods')).map((name) => [name, read(`pods/${name}`)])),
  };
}

const ok = ({ status, output }) => assert.equal(status, 0, output);

/** Every running service can still log in, in the database and in the broker. */
function assertEveryServiceLogsIn(cloud) {
  const database = cloud.database();
  const pods = Object.entries(cloud.pods());
  const withDatabase = pods.filter(([, pod]) => pod.database.DB_USER);
  assert.ok(withDatabase.length >= 7, `services with a database: ${withDatabase.length}`);
  for (const [name, { database: login }] of withDatabase) assert.equal(login.DB_PASSWORD, database[login.DB_USER], name);
  for (const name of ['fleet-dispatch-engine', 'tracking-service']) {
    assert.equal(cloud.pods()[name].mqtt.MQTT_PASSWORD, cloud.secret('mosquitto-auth', 'bm-messaging').MQTT_PASSWORD, name);
  }
  assert.deepEqual(cloud.pods()['catalog-service'].link, cloud.secret('catalog-link'));
  assert.deepEqual(cloud.pods()['catalog-cms'].cms, cloud.secret('catalog-cms'));
  // They have no image yet, but their Secrets follow the same rule
  assert.equal(cloud.secret('db-n8n-orchestrator').DB_POSTGRESDB_PASSWORD, database.svc_n8n);
  assert.equal(cloud.secret('db-backup').PGPASSWORD, database.svc_backup);
}

test('a second run, complete or with --apps, leaves every password as it was', () => {
  const cloud = academy();
  const first = cloud.run();
  ok(first);
  assert.match(first.output, /returned 11 schemas/);
  assertEveryServiceLogsIn(cloud);
  const secrets = cloud.secrets();
  const passwords = Object.values(cloud.database());
  assert.equal(new Set(passwords).size, 12, 'one password per role');

  const complete = cloud.run();
  ok(complete);
  assert.deepEqual(cloud.secrets(), secrets);
  assertEveryServiceLogsIn(cloud);

  const partial = cloud.run(['--apps', 'payment-service', '--tag', 'next']);
  ok(partial);
  assert.match(cloud.pods()['payment-service'].release, /image\.tag=next/);
  assert.match(cloud.pods()['inventory-service'].release, /image\.tag=test/);
  assert.deepEqual(cloud.secrets(), secrets);
  assertEveryServiceLogsIn(cloud);

  const values = Object.entries(secrets).flatMap(([name, data]) => Object.entries(data)
    .filter(([key]) => /PASSWORD|KEY|TOKEN|SALT|password/.test(key)).map(([key, value]) => [`${name} ${key}`, value]));
  assert.ok(values.length > 20);
  for (const { output } of [first, complete, partial]) {
    for (const [name, value] of values) assert.ok(!output.includes(value), `${name} is in the output`);
    assert.ok(!output.includes('rds-admin-password'));
  }
});

test('a run that stops between the Secrets and the SQL: the next one applies those passwords', () => {
  const cloud = academy();
  assert.notEqual(cloud.run(['--infra-only'], 'create secret generic bm-db-init').status, 0);
  const secrets = cloud.secrets();
  assert.equal(Object.keys(secrets).length, 12);
  assert.equal(cloud.database(), undefined);

  ok(cloud.run(['--infra-only']));
  assert.deepEqual(cloud.secrets(), secrets);
  assert.equal(cloud.database().svc_payment, secrets['bm-apps.db-payment-service'].DB_PASSWORD);
  assert.equal(cloud.database().svc_n8n, secrets['bm-apps.db-n8n-orchestrator'].DB_POSTGRESDB_PASSWORD);
  assert.equal(cloud.database().svc_backup, secrets['bm-apps.db-backup'].PGPASSWORD);
});

test('only the service whose Secret was deleted gets a new password', () => {
  const cloud = academy();
  ok(cloud.run(['--infra-only']));
  const before = cloud.database();
  cloud.deleteSecret('db-payment-service');
  ok(cloud.run(['--infra-only']));
  const { svc_payment: now, ...others } = cloud.database();
  const { svc_payment: old, ...same } = before;
  assert.notEqual(now, old);
  assert.equal(now, cloud.secret('db-payment-service').DB_PASSWORD);
  assert.deepEqual(others, same);
});

test('a Secret that cannot be read stops up.sh, and no password changes', async (t) => {
  const cloud = academy();
  ok(cloud.run());
  const secrets = cloud.secrets();
  const database = cloud.database();
  for (const [name, namespace, ...args] of [
    ['db-payment-service', 'bm-apps', '--infra-only'], ['db-n8n-orchestrator', 'bm-apps', '--infra-only'],
    ['db-backup', 'bm-apps', '--infra-only'], ['mosquitto-auth', 'bm-messaging'], ['monitoring-grafana', 'bm-observability'],
    ['catalog-link', 'bm-apps'], ['catalog-cms', 'bm-apps'],
  ]) {
    await t.test(name, () => {
      const { status, stderr } = cloud.run(args, `get secret ${name} `);
      assert.notEqual(status, 0);
      assert.match(stderr, new RegExp(`the Secret ${namespace}/${name} could not be read`));
      assert.match(stderr, /run bash scripts\/academy\/down\.sh/);
      assert.deepEqual(cloud.secrets(), secrets);
      assert.deepEqual(cloud.database(), database);
      assertEveryServiceLogsIn(cloud);
    });
  }
});
