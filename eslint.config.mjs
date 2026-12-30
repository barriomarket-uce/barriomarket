import nx from '@nx/eslint-plugin';

/**
 * Bounded-context scopes from the architecture proposal (section 9.1).
 * Each project.json declares exactly one `scope:*`, one `type:*` and, when
 * applicable, one `lang:*` tag. `lang:*` tags are informational only.
 */
const domainScopes = [
  'edge',
  'auth',
  'order',
  'payment',
  'catalog',
  'inventory',
  'merchant',
  'fleet',
  'billing',
  'notification',
  'reporting',
  'ai',
  'automation',
];

/** A domain may depend only on itself, shared code and generated contracts. */
const domainConstraints = domainScopes.map((scope) => ({
  sourceTag: `scope:${scope}`,
  onlyDependOnLibsWithTags: [`scope:${scope}`, 'scope:shared', 'type:contracts'],
}));

export default [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: [
      '**/dist',
      '**/out-tsc',
      '**/coverage',
      '**/node_modules',
      '.nx',
      '**/target',
      '**/vendor',
      '**/.venv',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          allow: [],
          depConstraints: [
            ...domainConstraints,
            // Shared code must never reach into a bounded context.
            {
              sourceTag: 'scope:shared',
              onlyDependOnLibsWithTags: ['scope:shared', 'type:contracts'],
            },
            // Contracts are leaves of the graph: generated code depends on nothing.
            { sourceTag: 'type:contracts', onlyDependOnLibsWithTags: [] },
          ],
        },
      ],
    },
  },
];
