// How up.sh waits for the nodes: the normal start, the one of 2027-01-02, when the lab stopped the new instances, and
// the deadline. kubectl, aws and the clock are functions of the shell.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const nodesLib = fileURLToPath(new URL('./nodes.sh', import.meta.url)).replaceAll('\\', '/');
const base = mkdtempSync(join(tmpdir(), 'bm-nodes-'));
after(() => rmSync(base, { recursive: true, force: true }));

const ACCOUNT = '123456789012';
const DENIED = `An error occurred (AccessDeniedException) when calling the LookupEvents operation: User: arn:aws:sts::${ACCOUNT}:assumed-role/voclabs/user99=someone@example.com is not authorized`;
const STOPPED = JSON.stringify([
  JSON.stringify({
    eventTime: '2027-01-02T08:55:03Z', eventName: 'StopInstances', requestParameters: { instancesSet: { items: [{ instanceId: 'i-a' }] } },
    userIdentity: { type: 'AssumedRole', arn: `arn:aws:sts::${ACCOUNT}:assumed-role/vocareum/resource`, accountId: ACCOUNT, sessionContext: { sessionIssuer: { userName: 'vocareum' } } },
  }),
]);

// ELAPSED is the simulated time. FAKE_NODES and FAKE_EC2 are functions of the test that print the state at that time.
const script = (fakes, { clock = 'timeout() { shift 3; "$@"; }', limits = '' } = {}) => `
set -Eeuo pipefail
trap 'echo "UNEXPECTED ERROR line $LINENO" >&2' ERR
REGION=us-east-1 CLUSTER=bm-academy NODES=3 UP_STARTED=2027-01-02T08:43:19 ELAPSED=0
log() { echo "$*"; }
warn() { echo "WARN: $*" >&2; }
fail() { echo "ERROR: $*" >&2; exit 1; }
sleep() { ELAPSED=$((ELAPSED + $1)); SECONDS=$((SECONDS + $1)); }
${clock}
node_line() { printf '%s|aws:///us-east-1a/%s|%s\\n' "$1" "$2" "$3"; }
ec2_line() { printf '%s\\t%s\\t%s+00:00\\r\\n' "$1" "$2" "\${3:-2027-01-02T08:53:54}"; }
FAKE_TRAIL() { printf '%s' "$TRAIL"; }
${fakes}
kubectl() { case "$*" in *"get nodes"*) FAKE_NODES ;; *"get events"*) echo "08:56 DeletingNode node-a" ;; *) exit 9 ;; esac; }
aws() {
  case "$*" in
    *StateReason*) echo "i-a terminated Client.UserInitiatedShutdown User initiated" ;;
    "ec2 describe-instances"*) FAKE_EC2 ;;
    "autoscaling "*) echo "taken out of service, account ${ACCOUNT} arn:aws:iam::${ACCOUNT}:role/x" ;;
    "cloudtrail "*) FAKE_TRAIL ;;
    *) exit 9 ;;
  esac
}
source "${nodesLib}"
${limits}
wait_nodes
echo "done at $ELAPSED"`;

function run(fakes, options) {
  const home = mkdtempSync(join(base, 'state-'));
  const env = { ...process.env, BM_ACADEMY_STATE_DIR: home.replaceAll('\\', '/'), TRAIL: STOPPED, DENIED };
  const started = Date.now();
  const { status, stdout, stderr } = spawnSync('bash', ['-c', script(fakes, options)], { encoding: 'utf8', env });
  let report = '';
  try {
    report = readdirSync(join(home, 'nodes')).map((name) => readFileSync(join(home, 'nodes', name), 'utf8')).join('');
  } catch {
    // Without a lost node there is no report
  }
  assert.ok(!stderr.includes('UNEXPECTED'), stderr);
  for (const secret of [ACCOUNT, 'arn:aws', 'user99', 'example.com']) assert.ok(!(stdout + stderr + report).includes(secret), `shows ${secret}`);
  return { status, stdout, stderr, report, seconds: (Date.now() - started) / 1000 };
}

const ALL_READY = `
FAKE_NODES() { node_line node-a i-a True; node_line node-b i-b True; node_line node-c i-c True; }
FAKE_EC2() { ec2_line i-a running; ec2_line i-b running; ec2_line i-c running; }`;

test('goes on at once when the nodes are ready', () => {
  const { status, stdout, stderr, report } = run(ALL_READY);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /done at 0$/m);
  assert.equal(stderr + report, '');
});

test('waits for a node that is not ready yet', () => {
  const { status, stdout, stderr } = run(`${ALL_READY}
FAKE_NODES() {
  node_line node-a i-a True; node_line node-b i-b True
  if ((ELAPSED >= 60)); then node_line node-c i-c True; elif ((ELAPSED >= 30)); then node_line node-c i-c False; fi
}`);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /Nodes ready: 2 of 3[^]*Nodes ready: 3 of 3[^]*done at 60$/m);
  assert.equal(stderr, '');
});

// As on 2027-01-02: two of the three were already replaced, and the third one was deleted during the wait
const REPLACED = `
FAKE_NODES() {
  node_line node-d i-d True; node_line node-e i-e True
  if ((ELAPSED < 20)); then node_line node-a i-a True; fi
  if ((ELAPSED >= 30)); then node_line node-f i-f True; fi
}
FAKE_EC2() {
  ec2_line i-b terminated; ec2_line i-c terminated; ec2_line i-old terminated 2027-01-02T08:10:00
  ec2_line i-d running; ec2_line i-e running; ec2_line i-f running
  ec2_line i-a stopped
}`;

test('does not wait for the nodes that AWS replaced, and says which ones were lost', () => {
  const { status, stdout, stderr, report } = run(REPLACED);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /done at 30$/m);
  for (const id of ['i-a', 'i-b', 'i-c']) assert.equal(stderr.split(`Instance ${id} `).length, 2, stderr);
  assert.match(stderr, /Node node-a disappeared/);
  assert.ok(!stderr.includes('i-old'), 'an instance of an earlier cycle is not a lost one');
  assert.match(report, /i-a terminated Client\.UserInitiatedShutdown/);
  assert.match(report, /account <account> <arn>/);
  assert.match(report, /DeletingNode node-a/);
  assert.match(report, /2027-01-02T08:55:03Z StopInstances role: vocareum i-a/);
});

test('a stopped node that Kubernetes still shows as Ready does not count', () => {
  const { status, stdout, stderr } = run(`
FAKE_NODES() { node_line node-a i-a True; node_line node-b i-b True; node_line node-c i-c True; if ((ELAPSED >= 40)); then node_line node-d i-d True; fi; }
FAKE_EC2() { ec2_line i-a stopping; ec2_line i-b running; ec2_line i-c running; ec2_line i-d running; }`);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /Nodes ready: 2 of 3[^]*done at 40$/m);
  assert.match(stderr, /Instance i-a of the cluster is 'stopping'/);
});

test('fails at the deadline, with the state of the nodes', () => {
  const { status, stdout, stderr, report } = run(`${ALL_READY}
FAKE_NODES() { node_line node-a i-a True; node_line node-b i-b False; }`);
  assert.equal(status, 1);
  assert.ok(!stdout.includes('done at'));
  assert.match(stderr, /Only 1 of 3 nodes were ready in 20 minutes, 2 missing/);
  assert.match(stderr, /node-a: Ready=True, instance i-a running\n\s+node-b: Ready=False, instance i-b running/);
  assert.match(stderr, /down\.sh/);
  assert.equal(report.split('===').length, 2, 'one report');
});

test('a read that fails is not a lost node', () => {
  const { status, stdout, stderr, report } = run(`${ALL_READY}
FAKE_NODES() {
  ((ELAPSED < 10 || ELAPSED >= 40)) || return 1
  node_line node-a i-a True; node_line node-b i-b True
  if ((ELAPSED >= 40)); then node_line node-c i-c True; fi
}`);
  assert.equal(status, 0, stderr);
  assert.match(stdout, /done at 40$/m);
  assert.equal(stderr.split('could not be read').length, 2, stderr);
  assert.ok(!stderr.includes('disappeared'));
  assert.equal(report, '');
});

test('says that the state is not known when nothing can be read', () => {
  const { status, stderr } = run(`FAKE_NODES() { return 1; }\nFAKE_EC2() { return 1; }`);
  assert.equal(status, 1);
  assert.match(stderr, /Only 0 of 3 nodes[^]*It could not be read/);
});

test('goes on when the lab denies CloudTrail, without writing its message', () => {
  const { status, stderr, report } = run(`${REPLACED}\nFAKE_TRAIL() { echo "$DENIED" >&2; return 254; }`);
  assert.equal(status, 0, stderr);
  assert.match(report, /CloudTrail, StopInstances\ncould not be read \(AccessDeniedException\)/);
});

// With the real timeout, which needs real commands
test('a report that does not answer neither fails up.sh nor moves the deadline', () => {
  const { status, stdout, stderr, report, seconds } = run(REPLACED, {
    clock: 'timeout() { case "$*" in *StateReason*|*autoscaling*|*events*) command timeout "$3" sleep 60 ;; *) shift 3; "$@" ;; esac; }',
    limits: 'NODE_REPORT_SECONDS=2',
  });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /done at 30$/m);
  assert.match(report, /EC2 instances\ncould not be read \(no answer\)/);
  assert.ok(seconds < 30, `${seconds} s`);
});
