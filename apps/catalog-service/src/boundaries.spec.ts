import { ESLint } from 'eslint';
import { expect, test } from 'vitest';

const eslint = new ESLint();

/** The rules that the code breaks in that file, with the real configuration of the project. */
async function problems(file: string, code: string): Promise<(string | null)[]> {
  const [{ messages }] = await eslint.lintText(code, { filePath: file });
  return messages.map(({ ruleId }) => ruleId).filter((rule) => rule?.startsWith('no-restricted'));
}

test('the domain only imports the domain', async () => {
  for (const module of ['fastify', 'node:crypto', '../adapters/metrics.js', '../ports/catalog-cache.js', '../config.js', './../service.js']) {
    expect(await problems('src/domain/new.ts', `import * as x from '${module}';\nexport { x };\n`), module).toEqual(['no-restricted-imports']);
  }
  expect(await problems('src/domain/new.ts', `export const x = import('fastify');\n`)).toEqual(['no-restricted-syntax']);
  expect(await problems('src/domain/new.ts', `export const x = fetch(String(process.env.X));\n`)).toHaveLength(2);
  expect(await problems('src/domain/new.ts', `import { toMoney } from './money.js';\nexport { toMoney };\n`)).toEqual([]);
}, 60_000);

test('ports and use cases do not know the adapters', async () => {
  const adapter = `import { Metrics } from '../adapters/metrics.js';\nexport { Metrics };\n`;
  expect(await problems('src/ports/new.ts', adapter)).toEqual(['no-restricted-imports']);
  expect(await problems('src/app/new.ts', adapter)).toEqual(['no-restricted-imports']);
  expect(await problems('src/app/new.ts', `import { indexOf } from '../domain/catalog.js';\nexport { indexOf };\n`)).toEqual([]);
}, 60_000);
