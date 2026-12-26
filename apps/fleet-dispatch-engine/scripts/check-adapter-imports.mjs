// Fails when a driving adapter imports the application layer.
//
// .go-arch-lint.yml lets the kafka and grpcserver components "depend on" app only so that deepScan
// accepts the use case injected by the composition root (app.DispatchService passed as
// ports.DispatchUseCase or ports.TripControlUseCase). That entry would also allow a real import, so
// this check keeps the hexagonal rule strict: the kafka, mqtt and grpcserver adapters may reach the use
// cases only through the interfaces of internal/ports, never by importing internal/app (ADR-004, "Implementación (BM-24)").
import { execFileSync } from 'node:child_process';

const MODULE = 'github.com/barriomarket/fleet-dispatch-engine';
const FORBIDDEN = `${MODULE}/internal/app`;
const ADAPTERS = [
  './internal/adapters/kafka/...',
  './internal/adapters/mqtt/...',
  './internal/adapters/grpcserver/...',
];

const out = execFileSync('go', ['list', '-deps', '-f', '{{.ImportPath}}', ...ADAPTERS], {
  encoding: 'utf8',
  env: { ...process.env, GOWORK: 'off' },
});
const offending = out
  .split(/\r?\n/)
  .filter((pkg) => pkg === FORBIDDEN || pkg.startsWith(`${FORBIDDEN}/`));

if (offending.length > 0) {
  console.error(`the driving adapters must not import ${FORBIDDEN} (use the ports interfaces; see ADR-004):`);
  for (const pkg of offending) console.error(`  ${pkg}`);
  process.exit(1);
}
console.log(`OK - ${ADAPTERS.join(', ')} do not import ${FORBIDDEN}`);
