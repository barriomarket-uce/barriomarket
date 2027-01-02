// The scripts open port-forwards to Services. kubectl refuses a port that the Service does not publish, and nothing said
// so until purchase-recovery.sh ran in AWS with the port of the container (BM-68). Needs helm, without network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test } from 'node:test';
import { parseAllDocuments } from 'yaml';

const VALUES = 'infra/helm/values/academy';
// These two do not come from a manifest of this repository: the chart of Kong (kong/kong) and the operator of Kafka
const published = new Map([
  ['bm-edge/kong-kong-proxy', [80]],
  ['bm-messaging/bm-kafka-kafka-bootstrap', kafkaPorts()],
]);

function kafkaPorts() {
  const kafka = parseAllDocuments(readFileSync('infra/k8s/academy/kafka.yaml', 'utf8')).map((d) => d.toJS()).find((d) => d?.kind === 'Kafka');
  return kafka.spec.kafka.listeners.map(({ port }) => port);
}

function addServices(yaml, namespace) {
  for (const document of parseAllDocuments(yaml)) {
    const { kind, metadata, spec } = document.toJS() ?? {};
    if (kind === 'Service') published.set(`${metadata.namespace ?? namespace}/${metadata.name}`, spec.ports.map(({ port }) => port));
  }
}

// The same names and values as up.sh
const template = (name, chart, ...args) => execFileSync('helm', ['template', name, chart, '-n', 'bm-apps', ...args], { encoding: 'utf8' });
for (const file of globSync(`${VALUES}/*.yaml`)) {
  const app = basename(file, '.yaml');
  if (!/-(service|engine)$|^web$/.test(app)) continue; // the others are values of external charts
  addServices(template(app, 'infra/helm/bm-service', '-f', file, '--set', 'image.repository=test', '--set', 'image.tag=test'), 'bm-apps');
}
addServices(template('catalog-cms', 'infra/helm/catalog-cms', '--set', 'image.repository=test', '--set-string', 'image.tag=test', '--set-string', 'demoTenantId=test'), 'bm-apps');
for (const file of globSync('infra/k8s/academy/*.yaml')) addServices(readFileSync(file, 'utf8'), '');

/** The port-forwards of a script, to a Service or to a pod. One that cannot be read is a failure, not a missing check. */
function forwards(text) {
  const lines = text.replace(/\s*\\\r?\n\s*/g, ' ').split('\n').filter((line) => !/^\s*#/.test(line));
  const found = [];
  for (const line of lines) {
    // The function that starts them, its callers with the same arguments, the messages and the files of the logs
    const command = line.replace(/\b(try_)?port_forward(\(\) \{| "\$@")/g, '').replace(/"port-forward to [^"]*"/g, '').replace(/port-forward\.(sh|log)/g, '');
    if (!/port[-_]forward\b|\b(svc|services?)\//.test(command) || /port-forward "\$target" "\$\{port\}:\$\{remote\}"/.test(command)) continue;
    const match =
      /\b(?:try_)?port_forward (?<namespace>\S+) (?<target>\S+) (?<port>\d+)(?=\s|$)/.exec(command) ??
      /\bkubectl (?:.* )?-n (?<namespace>\S+) port-forward (?<target>\S+) "?[^\s":]*:(?<port>\d+)"?(?=\s|$)/.exec(command);
    assert.ok(match, `this port-forward could not be read: ${line.trim()}`);
    const { namespace, target, port } = match.groups;
    found.push({ namespace: namespace.replaceAll('"', '').replace(/^\$\{?APP_NAMESPACE\}?$/, 'bm-apps'), target: target.replaceAll('"', ''), port: Number(port) });
  }
  return found;
}

const scripts = globSync(['scripts/academy/*.sh', 'scripts/academy/lib/*.sh']).map((file) => [basename(file), readFileSync(file, 'utf8')]);
for (const [name, text] of scripts.filter(([, content]) => /port[-_]forward/.test(content))) {
  test(`${name} asks for ports that its Services publish`, () => {
    for (const { namespace, target, port } of forwards(text)) {
      if (target.startsWith('pod/')) continue;
      const ports = published.get(`${namespace}/${target.replace(/^(svc|services?)\//, '')}`);
      assert.ok(ports, `${target} is not a known Service of ${namespace}`);
      assert.ok(ports.includes(port), `${target} publishes ${ports.join(', ')}, not ${port}`);
    }
  });
}

test('finds the port-forwards of the scripts', () => {
  assert.ok(scripts.flatMap(([, text]) => forwards(text)).some(({ target }) => target === 'svc/auth-tenant-service'));
});

test('reads the two ways of starting one, and refuses the rest', () => {
  assert.deepEqual(forwards('  port_forward "$APP_NAMESPACE" svc/web 80\n# port_forward x svc/y 1'), [{ namespace: 'bm-apps', target: 'svc/web', port: 80 }]);
  assert.deepEqual(forwards('kubectl -n bm-edge \\\n  port-forward svc/kong "${port}:80" >/dev/null &'), [{ namespace: 'bm-edge', target: 'svc/kong', port: 80 }]);
  assert.throws(() => forwards('port_forward bm-apps svc/web "$PORT"'), /could not be read/);
  assert.throws(() => forwards('kubectl port-forward svc/web 80'), /could not be read/);
});
