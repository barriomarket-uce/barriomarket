import type { Core } from '@strapi/strapi';
import { MAX_PHOTO_BYTES } from './plugins';

const config: Core.Config.Middlewares = [
  'strapi::logger',
  'strapi::errors',
  'strapi::security',
  'strapi::cors',
  'strapi::query',
  // The upload stops here, before the whole file is on the disk
  { name: 'strapi::body', config: { formidable: { maxFileSize: MAX_PHOTO_BYTES } } },
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
];

export default config;
