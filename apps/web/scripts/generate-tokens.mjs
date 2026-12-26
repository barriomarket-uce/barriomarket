// Writes src/styles/tokens.css from docs/ux/propuesta/tokens.json. The result is versioned because docs/ is
// not part of the image build context; generate-tokens.test.mjs fails when they differ.
//   node apps/web/scripts/generate-tokens.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TOKENS_JSON = new URL('../../../docs/ux/propuesta/tokens.json', import.meta.url);
export const TOKENS_CSS = new URL('../src/styles/tokens.css', import.meta.url);

const kebab = (name) => name.toLowerCase().replace(/[/_]/g, '-');

export function tokensCss({ collections }) {
  const primitives = collections.primitives.variables;
  const resolve = (value) =>
    String(value).replace(/^\{(.+)\}$/, (_, name) => {
      if (!(name in primitives)) throw new Error(`Unknown primitive ${name}`);
      return primitives[name];
    });
  const light = [];
  const dark = [];
  for (const [name, value] of Object.entries(collections.semantic.variables)) {
    light.push([`--${kebab(name)}`, resolve(value.light)]);
    dark.push([`--${kebab(name)}`, resolve(value.dark)]);
  }
  for (const [name, value] of Object.entries(collections['order-status'].variables)) {
    light.push([`--status-${kebab(name)}`, resolve(value.light)]);
    dark.push([`--status-${kebab(name)}`, resolve(value.dark)]);
  }
  // Fixed pairs of background and text, the same in both modes
  for (const [collection, prefix] of [['ai-verification', 'ai'], ['invoice-status', 'invoice']]) {
    for (const [name, { bg, fg }] of Object.entries(collections[collection].variables)) {
      light.push([`--${prefix}-${kebab(name)}-bg`, resolve(bg)], [`--${prefix}-${kebab(name)}-fg`, resolve(fg)]);
    }
  }
  for (const [collection, prefix] of [['spacing', 'space'], ['radius', 'radius'], ['size', 'size']]) {
    for (const [name, value] of Object.entries(collections[collection].variables)) {
      light.push([`--${prefix}-${kebab(name)}`, `${value}px`]);
    }
  }
  const block = (entries, indent) => entries.map(([name, value]) => `${indent}${name}: ${value};\n`).join('');
  return `/* Generated from docs/ux/propuesta/tokens.json by scripts/generate-tokens.mjs. Do not edit. */
:root {
  color-scheme: light dark;
${block(light, '  ')}}

@media (prefers-color-scheme: dark) {
  :root {
${block(dark, '    ')}  }
}
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync(TOKENS_CSS, tokensCss(JSON.parse(readFileSync(TOKENS_JSON, 'utf8'))));
}
