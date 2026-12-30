// Direction of the dependencies: adapters -> app -> ports -> domain. src/boundaries.spec.ts checks that these rules
// refuse what they have to refuse.
const only = (files, regex, message) => ({
  files,
  rules: {
    'no-restricted-imports': ['error', { patterns: [{ regex, message }] }],
    'no-restricted-globals': ['error', 'process', 'fetch', 'Buffer'],
    // import() is not covered by the rule above
    'no-restricted-syntax': ['error', 'ImportExpression', 'TSImportEqualsDeclaration'],
  },
});

export default [
  only(['src/domain/**/*.ts'], '^(?!\\./[^/]+$)', 'The domain only imports the domain.'),
  only(['src/ports/**/*.ts'], '^(?!(\\.|\\.\\./domain)/[^/]+$)', 'A port only imports the domain.'),
  only(['src/app/**/*.ts'], '^(?!(\\.|\\.\\./(domain|ports))/[^/]+$)', 'A use case only imports the domain and the ports.'),
  { files: ['src/**/*.spec.ts'], rules: { 'no-restricted-imports': 'off', 'no-restricted-globals': 'off', 'no-restricted-syntax': 'off' } },
];
