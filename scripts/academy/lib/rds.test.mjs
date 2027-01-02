// Which RDS instance purchase-recovery.sh restarts: only the one that the services of this cluster use. The rest is refused.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOST = 'bm-academy-pg.abc.us-east-1.rds.amazonaws.com';
const rds = fileURLToPath(new URL('./rds.sh', import.meta.url)).replaceAll('\\', '/');
const target = fileURLToPath(new URL('./target.sh', import.meta.url)).replaceAll('\\', '/');
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, ...env } });

const SCRIPT = `
set -euo pipefail
REGION=us-east-1 ACADEMY_CONTEXT=bm-academy APP_NAMESPACE=bm-apps
fail() { echo "$*" >&2; exit 1; }
kube() { printf '%s' "$FAKE_HOST" | base64; }
aws() {
  case "$1 $2" in
    "eks describe-cluster") [[ "$FAKE_VPC" == none ]] && return 1; echo "$FAKE_VPC" ;;
    "rds describe-db-instances") [[ "$*" == *"=='$FAKE_HOST'"* ]] || exit 9; [[ "$FAKE_RDS" == none ]] && return 1; printf "$FAKE_RDS" ;;
    *) exit 9 ;;
  esac
}
source "${rds}"
rds_of_cluster
echo "instance=$RDS_INSTANCE"`;
const check = ({ host = HOST, vpc = 'vpc-1', found = 'bm-academy-pg\\tvpc-1\\tavailable\\r\\n' } = {}) =>
  bash(SCRIPT, { FAKE_HOST: host, FAKE_VPC: vpc, FAKE_RDS: found });

test('takes the instance that the services use, in the VPC of the cluster', () => {
  const { status, stdout, stderr } = check();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^instance=bm-academy-pg$/m);
});

const refused = {
  'no instance has that address': [{ found: '' }, /not the one of a single/],
  'two instances have it': [{ found: 'bm-academy-pg\\tvpc-1\\tavailable\\nother\\tvpc-1\\tavailable\\n' }, /not the one of a single/],
  'the instance has another name': [{ found: 'production\\tvpc-1\\tavailable\\n' }, /'production', expected 'bm-academy-pg'/],
  'it is in another network': [{ found: 'bm-academy-pg\\tvpc-2\\tavailable\\n' }, /not in the VPC/],
  'it is already restarting': [{ found: 'bm-academy-pg\\tvpc-1\\trebooting\\n' }, /is 'rebooting'/],
  'the Secret has no address': [{ host: '' }, /address of the database could not be read/],
  'the address is not a name': [{ host: "x'] || ['" }, /address of the database could not be read/],
  'the cluster does not answer': [{ vpc: 'none' }, /VPC of the cluster could not be read/],
  'RDS does not answer': [{ found: 'none' }, /RDS instances could not be read/],
};
for (const [name, [cloud, message]] of Object.entries(refused)) {
  test(`refuses when ${name}`, () => {
    const { status, stdout, stderr } = check(cloud);
    assert.equal(status, 1, stderr);
    assert.match(stderr, message);
    assert.match(stderr, /Nothing was changed/);
    assert.ok(!stdout.includes('instance='));
  });
}

// --- target_check_stable: the pods and the HPA, read before and after a pause ---
const STABLE = `
set -euo pipefail
PROFILE=integration
fail() { echo "$*" >&2; exit 1; }
sleep() { SLEPT=1; }
source "${target}"
kube() {
  case "$*" in
    *"get deploy"*) echo "$FAKE_DEPLOY" ;;
    *minReplicas*) echo 1 ;;
    *desiredReplicas*) echo "$FAKE_DESIRED" ;;
    *"get pods"*) if [[ -n "\${SLEPT:-}" ]]; then printf "$FAKE_AFTER"; else printf "$FAKE_BEFORE"; fi ;;
    *) exit 9 ;;
  esac
}
target_check_stable bm-apps 20 inventory-service
echo stable`;
const stable = ({ deploy = '1/1/1', desired = '1', before = 'inventory-1 0\\n', after = before } = {}) =>
  bash(STABLE, { FAKE_DEPLOY: deploy, FAKE_DESIRED: desired, FAKE_BEFORE: before, FAKE_AFTER: after });

test('goes on when the replicas are at their minimum and nothing moves', () => {
  const { status, stdout, stderr } = stable();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /stable/);
});
for (const [name, [cluster, message]] of Object.entries({
  'the HPA has not gone back': [{ deploy: '2/2/2' }, /needs 1/],
  'the HPA asks for another replica': [{ desired: '2' }, /asks for 2 replicas/],
  'a pod restarted in the pause': [{ after: 'inventory-1 1\\n' }, /changed in the last/],
  'a pod was replaced in the pause': [{ after: 'inventory-2 0\\n' }, /changed in the last/],
  'a pod is closing': [{ before: 'inventory-0 0 closing\\ninventory-1 0\\n' }, /is closing/],
})) {
  test(`does not start when ${name}`, () => {
    const { status, stderr } = stable(cluster);
    assert.equal(status, 1, stderr);
    assert.match(stderr, message);
    assert.match(stderr, /Nothing was changed/);
  });
}
