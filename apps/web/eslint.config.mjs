import next from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import base from '../../eslint.config.mjs';

export default [
  ...base,
  reactHooks.configs.flat['recommended-latest'],
  next.configs['core-web-vitals'],
  { settings: { next: { rootDir: import.meta.dirname } } },
  // This file imports the configuration of the workspace, which the module boundaries do not allow
  { ignores: ['eslint.config.mjs', '.next', 'out', 'next-env.d.ts', 'test-results', 'playwright-report'] },
];
