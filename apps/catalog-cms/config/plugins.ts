import type { Core } from '@strapi/strapi';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const config: Core.Config.Plugin = {
  upload: {
    config: {
      sizeLimit: MAX_PHOTO_BYTES,
      // An image can be small as a file and huge in memory. A larger one is kept, without its thumbnails
      sharp: { limitInputPixels: 25_000_000 },
      // No SVG: it can carry scripts, and the panel would serve it from its own address
      security: { allowedTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/avif'] },
    },
  },
};

export default config;
