import base from '../../eslint.config.mjs';
import boundaries from './eslint.boundaries.mjs';

export default [
  ...base,
  ...boundaries,
  // The first one imports the configuration of the workspace, which the module boundaries do not allow
  { ignores: ['eslint.config.mjs', 'dist', 'coverage', 'src/adapters/grpc/generated'] },
];
