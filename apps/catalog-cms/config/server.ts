import type { Core } from '@strapi/strapi';

const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Server => ({
  host: env('HOST', '0.0.0.0'),
  port: env.int('PORT', 1337),
  app: { keys: env.array('APP_KEYS')! },
  // The photos are in its uploads folder
  dirs: { public: env('PUBLIC_DIR', './public') },
});

export default config;
