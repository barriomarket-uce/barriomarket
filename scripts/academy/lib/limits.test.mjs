// What up.sh checks before it spends money: the EC2 instances of the lab, and then the connections of the database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { academy } from './fake-academy.mjs';

const CLUSTER = 'bm-academy';
const nodes = (count, state = 'running') => Array.from({ length: count }, () => ({ state, cluster: CLUSTER }));
const others = (count, state = 'running') => Array.from({ length: count }, () => ({ state }));
const ec2 = (instances, clusters = []) => ({ FAKE_EC2: JSON.stringify({ instances, clusters }) });
const PROD = ['--profile', 'full', '--infra-only'];
const QA = ['--profile', 'integration', '--infra-only'];

/** Each case is a new account. */
const allowed = {
  'PROD in an empty account': [PROD, ec2([])],
  'PROD with two other instances: 9 in all': [PROD, ec2(others(2))],
  'QA with six others: 9 in all': [QA, ec2(others(6))],
  'the ones that are stopped or ended do not count': [PROD, ec2([...others(2), ...others(5, 'terminated'), ...others(5, 'stopped')])],
  'PROD again, with its 7 nodes and two others': [PROD, ec2([...nodes(7), ...others(2)], ['another', CLUSTER])],
};
const refused = {
  'PROD with three others': [PROD, ec2(others(3)), /3 are running outside this cluster/],
  'one of them is starting': [PROD, ec2([...others(2), ...others(1, 'pending')]), /3 are running/],
  'QA with seven others': [QA, ec2(others(7)), /7 are running/],
  'PROD again, with three others': [PROD, ec2([...nodes(6), ...others(3)], [CLUSTER]), /3 are running/],
  'nodes of a cluster that no longer exists': [PROD, ec2(nodes(3)), /3 are running/],
  'a cluster with a similar name is another one': [PROD, ec2(nodes(3), [`${CLUSTER}-2`]), /3 are running/],
  'AWS does not answer': [PROD, ec2(null), /could not be counted/],
};

for (const [name, [args, cloud]] of Object.entries(allowed)) {
  test(`allowed: ${name}`, () => {
    const account = academy();
    const { status, output } = account.run(args, '', cloud);
    assert.equal(status, 0, output);
    assert.ok(account.terraform().includes('apply'));
  });
}

for (const [name, [args, cloud, message]] of Object.entries(refused)) {
  test(`refused: ${name}`, () => {
    const account = academy();
    const { status, stderr } = account.run(args, '', cloud);
    assert.notEqual(status, 0);
    assert.match(stderr, message);
    assert.match(stderr, /Nothing was created/);
    assert.ok(!account.terraform().includes('apply'));
    assert.ok(!account.costSession(), 'a cost session was opened');
  });
}

test('the same account, twice: the nodes of the first run do not stop the second', () => {
  const account = academy();
  assert.equal(account.run(PROD, '', ec2(others(2))).status, 0);
  const again = account.run(PROD, '', ec2([...others(2), ...nodes(6)], [CLUSTER]));
  assert.equal(again.status, 0, again.output);
  assert.equal(account.terraform().filter((command) => command === 'apply').length, 2);
});

test('a database that allows too few connections stops up.sh', () => {
  const account = academy();
  const { status, stderr } = account.run(PROD, '', { FAKE_MAX_CONNECTIONS: '60' });
  assert.notEqual(status, 0);
  assert.match(stderr, /The database allows 60 connections, 9 of them reserved, and the services need \d+/);
  assert.match(stderr, /down\.sh/);
});
