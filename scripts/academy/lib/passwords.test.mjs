// up.sh can run again on the same cluster, and Helm restarts only the services that change. This checks that every running
// service still holds the password that the database (or its broker) has.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { academy } from './fake-academy.mjs';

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
