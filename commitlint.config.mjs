/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // config-conventional types plus "infra" for infrastructure changes (infra/* branches)
    'type-enum': [
      2,
      'always',
      [
        'build',
        'chore',
        'ci',
        'docs',
        'feat',
        'fix',
        'infra',
        'perf',
        'refactor',
        'revert',
        'style',
        'test',
      ],
    ],
  },
};
