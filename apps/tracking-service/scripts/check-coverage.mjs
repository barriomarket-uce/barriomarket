// Fails when the statement coverage of a Go coverprofile is below a threshold (REQ-08, QA).
//
// The test target runs every unit test once with -coverpkg=./internal/domain/..., so the profile
// measures the domain package as exercised by all the unit tests (the same criterion as JaCoCo in
// order-command-service). Each test binary writes its own blocks for the domain files, so the same
// block appears several times: a block counts once, and it is covered if any binary ran it.
//
//   node scripts/check-coverage.mjs <coverprofile> <minimum percent>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Parses a Go coverprofile ("mode: ..." followed by "file:startLine.startCol,endLine.endCol stmts count")
 * and returns the covered and total statements, counting every block once.
 * @param {string} text
 * @returns {{ covered: number, total: number }}
 */
export function summarize(text) {
  const blocks = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('mode:')) continue;
    const match = /^(.+:\d+\.\d+,\d+\.\d+) (\d+) (\d+)$/.exec(line);
    if (!match) throw new Error(`invalid coverprofile line: ${line}`);
    const [, block, stmts, count] = match;
    const previous = blocks.get(block);
    const covered = Number(count) > 0 || (previous?.covered ?? false);
    blocks.set(block, { stmts: Number(stmts), covered });
  }
  let covered = 0;
  let total = 0;
  for (const block of blocks.values()) {
    total += block.stmts;
    if (block.covered) covered += block.stmts;
  }
  return { covered, total };
}

function main(argv) {
  const [profile, minimumArg] = argv;
  const minimum = Number(minimumArg);
  if (!profile || !Number.isFinite(minimum)) {
    console.error('usage: node scripts/check-coverage.mjs <coverprofile> <minimum percent>');
    process.exit(2);
  }
  const { covered, total } = summarize(readFileSync(profile, 'utf8'));
  if (total === 0) {
    console.error(`${profile}: no statements found`);
    process.exit(1);
  }
  const percent = (100 * covered) / total;
  const summary = `${profile}: ${percent.toFixed(1)}% of statements covered (${covered}/${total}), minimum ${minimum}%`;
  if (percent < minimum) {
    console.error(`FAIL - ${summary}`);
    process.exit(1);
  }
  console.log(`OK - ${summary}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
