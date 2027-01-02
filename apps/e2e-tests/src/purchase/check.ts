// The final check of a run against Docker Compose or deploy/kind: whether stock, money and orders agree.
//   npx tsx src/purchase/check.ts baseline <file>                    before the run
//   npx tsx src/purchase/check.ts prove <file> [adjusted SKU...]     makes a mistake of each kind in a copy of the data, and
//                                                                  fails if one is not found
//   npx tsx src/purchase/check.ts verify [file] [adjusted SKU...]    after it: waits for rest, and fails if something is wrong
import { readFileSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../lib/config.js';
import { findProblems, summary, type Snapshot } from './consistency.js';
import { FAULTS } from './faults.js';
import { composeSource, snapshotAtRest } from './snapshot.js';

function prove(now: Snapshot, baseline: Snapshot, adjusted: ReadonlySet<string>): number {
  let missed = 0;
  for (const { name, alter, expected } of FAULTS) {
    // The one that a fault changes is the first: it has to be a product that is compared
    const copy: Snapshot = structuredClone({ ...now, stock: now.stock.filter(({ sku }) => !adjusted.has(sku)) });
    const before = new Set(findProblems(copy, baseline, adjusted));
    const isAltered = alter(copy);
    const found = findProblems(copy, baseline, adjusted).find((problem) => !before.has(problem) && problem.includes(expected));
    if (!isAltered || !found) missed += 1;
    console.log(`${!isAltered ? 'NOTHING TO CHANGE' : found ? 'found' : 'MISSED'}  ${name}${found ? `: ${found}` : ''}`);
  }
  return missed === 0 ? 0 : 1;
}

async function main([action, file, ...adjusted]: string[]): Promise<number> {
  if (!['baseline', 'verify', 'prove'].includes(action ?? '') || (action !== 'verify' && !file)) {
    throw new Error('expected baseline <file>, verify [file] [adjusted SKU...] or prove <file> [adjusted SKU...]');
  }
  const now = await snapshotAtRest(composeSource(loadConfig().kafkaBrokers));
  if (action === 'baseline' && file) {
    writeFileSync(file, JSON.stringify(now));
    return 0;
  }
  const baseline = file ? (JSON.parse(readFileSync(file, 'utf8')) as Snapshot) : undefined;
  const problems = findProblems(now, baseline, new Set(adjusted));
  console.log(summary(now));
  console.log(problems.length === 0 ? '[OK] Stock, money and orders agree.' : `${problems.length} problems:\n${problems.slice(0, 50).join('\n')}`);
  if (action === 'prove' && baseline) return prove(now, baseline, new Set(adjusted));
  return problems.length === 0 ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
