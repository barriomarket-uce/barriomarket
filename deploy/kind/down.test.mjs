// down.sh deletes volumes, so this runs it with a docker and a kind that only write down what they are asked for.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'kind-down-'));
after(() => rmSync(home, { recursive: true, force: true }));
for (const name of ['docker', 'kind', 'kubectl', 'helm']) {
  writeFileSync(join(home, name), `#!/usr/bin/env bash\necho "${name} $*" >>"$HOME/calls"\n`);
  chmodSync(join(home, name), 0o755);
}

/** What a script does with a project: its exit code, and the calls that it made. */
function run(script, project) {
  const calls = join(home, 'calls');
  rmSync(calls, { force: true });
  const env = { ...process.env, HOME: home.replaceAll('\\', '/'), PATH: `${home}${delimiter}${process.env.PATH}` };
  delete env.KIND_COMPOSE_PROJECT;
  if (project !== undefined) env.KIND_COMPOSE_PROJECT = project;
  const { status, stderr } = spawnSync('bash', [`deploy/kind/${script}`], { env, encoding: 'utf8' });
  return { status, stderr, calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [] };
}

for (const project of ['barriomarket', 'barriomarket-e2e', 'another-project', 'my-barriomarket-kind']) {
  for (const script of ['down.sh', 'up.sh']) {
    test(`${script} refuses the project ${project} and calls nothing`, () => {
      const { status, stderr, calls } = run(script, project);
      assert.equal(status, 1);
      assert.match(stderr, new RegExp(`the project of Docker Compose is "${project}".*Nothing was changed`));
      assert.deepEqual(calls, []);
    });
  }
}

for (const [project, expected] of [[undefined, 'barriomarket-kind'], ['barriomarket-kind-2', 'barriomarket-kind-2']]) {
  test(`down.sh deletes the containers and volumes of ${expected} only`, () => {
    const { status, calls } = run('down.sh', project);
    assert.equal(status, 0);
    const compose = calls.filter((call) => call.startsWith('docker compose'));
    assert.equal(compose.length, 1);
    assert.match(compose[0], new RegExp(`^docker compose -p ${expected} -f \\S+/deploy/compose/docker-compose.yml .*down --volumes$`));
    // The cluster goes first: its nodes are in the network of the project
    assert.ok(calls.findIndex((call) => call.startsWith('kind delete cluster')) < calls.indexOf(compose[0]));
  });
}
