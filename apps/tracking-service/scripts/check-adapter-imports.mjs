// Fails when an adapter imports the application layer or another adapter.
//
// .go-arch-lint.yml lets some adapters "depend on" app, and on the adapter whose implementation cmd
// injects into them, only so that deepScan accepts the injection. Those entries would also allow a real
// import, so this check keeps the hexagonal rule strict: adapters reach the rest of the service only
// through internal/ports (ADR-004).
import { execFileSync } from 'node:child_process';

const ROOT = 'github.com/barriomarket/tracking-service/internal';
const ADAPTERS = `${ROOT}/adapters`;
// Support packages: not adapters of their own.
const SHARED = new Set([`${ADAPTERS}/problem`]);

const out = execFileSync('go', ['list', '-f', '{{.ImportPath}} {{join .Imports " "}}', './internal/adapters/...'], {
  encoding: 'utf8',
  env: { ...process.env, GOWORK: 'off' },
});
const adapterOf = (pkg) => pkg.slice(ADAPTERS.length + 1).split('/')[0];
const offending = [];
for (const line of out.split(/\r?\n/).filter(Boolean)) {
  const [pkg, ...imports] = line.split(' ');
  for (const dep of imports) {
    const app = dep === `${ROOT}/app` || dep.startsWith(`${ROOT}/app/`);
    const other = dep.startsWith(`${ADAPTERS}/`) && !SHARED.has(dep) && adapterOf(dep) !== adapterOf(pkg);
    if (app || other) offending.push(`${pkg} imports ${dep}`);
  }
}
if (offending.length > 0) {
  console.error('adapters must use internal/ports, not the application nor other adapters (ADR-004):');
  for (const o of offending) console.error(`  ${o}`);
  process.exit(1);
}
console.log('OK - no adapter imports internal/app or another adapter');
