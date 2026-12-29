import base from '../../eslint.config.mjs';

export default [
  ...base,
  // The types of Strapi want a text, and Strapi itself refuses to start without its variables
  { files: ['config/**/*.ts'], rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
  // This file imports the configuration of the workspace, which the module boundaries do not allow
  { ignores: ['eslint.config.mjs', 'dist', 'types/generated', '.strapi', '.cache', 'public'] },
];
