// Generates the TypeScript code of the gRPC contract. With --check it changes nothing, and fails when the code in
// the repository is not the one of the .proto.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT = fileURLToPath(new URL('..', import.meta.url));
const OUT = 'src/adapters/grpc/generated';
const PROTO = '../../libs/contracts/proto';
const buf = createRequire(import.meta.url).resolve('@bufbuild/buf/bin/buf');

function generate(root) {
  const args = [buf, 'generate', PROTO, '--path', `${PROTO}/barriomarket/catalog`, '--include-imports', '--output', root];
  const { status, stderr } = spawnSync(process.execPath, args, { cwd: PROJECT, encoding: 'utf8' });
  if (status !== 0) throw new Error(`buf generate: ${stderr}`);
}

/** Content of every file, without the difference of the line endings. */
function read(folder) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return new Map(
    files.map((file) => {
      const path = join(file.parentPath, file.name);
      return [path.slice(folder.length + 1).replaceAll('\\', '/'), readFileSync(path, 'utf8').replaceAll('\r\n', '\n')];
    }),
  );
}

if (process.argv.includes('--check')) {
  const folder = mkdtempSync(join(tmpdir(), 'catalog-proto-'));
  try {
    generate(folder);
    const expected = read(join(folder, OUT));
    const current = read(join(PROJECT, OUT));
    const names = new Set([...expected.keys(), ...current.keys()]);
    const different = [...names].filter((name) => expected.get(name) !== current.get(name));
    if (different.length > 0) {
      console.error(`Not the code of the .proto: ${different.join(', ')}. Run: npx nx run catalog-service:generate`);
      process.exitCode = 1;
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
} else {
  rmSync(join(PROJECT, OUT), { recursive: true, force: true });
  generate('.');
}
