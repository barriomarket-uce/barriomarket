import type { Core } from '@strapi/strapi';

/** The names of the variables are the ones of the db-catalog-service Secret (scripts/academy/up.sh). */
const config = ({ env }: Core.Config.Shared.ConfigParams): Core.Config.Database => ({
  connection: {
    client: 'postgres',
    connection: {
      host: env('DB_HOST')!,
      port: env.int('DB_PORT', 5432),
      database: env('DB_NAME')!,
      user: env('DB_USER')!,
      password: env('DB_PASSWORD')!,
      // The schema that svc_catalog owns. It has no privileges on the others
      schema: 'catalog',
      // As sslmode=require: RDS encrypts, and its certificate authority is not in the image
      ssl: env.bool('DB_SSL', true) && { rejectUnauthorized: false },
    },
    pool: { min: 0, max: 5 },
    acquireConnectionTimeout: 60_000,
  },
});

export default config;
