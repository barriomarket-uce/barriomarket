// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { TOKENS_CSS, TOKENS_JSON, tokensCss } from './generate-tokens.mjs';

test('tokens.css is the one generated from tokens.json', () => {
  const expected = tokensCss(JSON.parse(readFileSync(TOKENS_JSON, 'utf8')));
  expect(readFileSync(TOKENS_CSS, 'utf8').replaceAll('\r\n', '\n')).toBe(expected);
});

test('references are resolved for both modes and an unknown one fails', () => {
  const variables = (value) => ({ collections: {
    primitives: { variables: { 'crema/100': '#FBF7F2' } },
    semantic: { variables: { 'bg/canvas': { light: value, dark: '#000000' } } },
    'order-status': { variables: {} }, 'ai-verification': { variables: {} }, 'invoice-status': { variables: {} },
    spacing: { variables: { 4: 16 } }, radius: { variables: {} }, size: { variables: {} },
  } });
  const css = tokensCss(variables('{crema/100}'));
  expect(css).toContain('  --bg-canvas: #FBF7F2;');
  expect(css).toContain('    --bg-canvas: #000000;');
  expect(css).toContain('  --space-4: 16px;');
  expect(() => tokensCss(variables('{nope}'))).toThrow('Unknown primitive nope');
});
