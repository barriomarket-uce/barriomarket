import { expect, test } from 'vitest';
import { loadConfig } from './config.js';

const ENV = {
  REDIS_ADDR: 'redis:6379',
  STRAPI_URL: 'http://catalog-cms:1337',
  CATALOG_READ_TOKEN: 'r'.repeat(32),
  CATALOG_NOTICE_KEY: 'n'.repeat(32),
};

test('reads the environment, with defaults only for what is not an address or a secret', () => {
  expect(loadConfig(ENV)).toEqual({
    httpPort: 8080,
    grpcPort: 9090,
    logLevel: 'info',
    redis: { host: 'redis', port: 6379 },
    strapiUrl: ENV.STRAPI_URL,
    readToken: ENV.CATALOG_READ_TOKEN,
    noticeKey: ENV.CATALOG_NOTICE_KEY,
  });
  expect(() => loadConfig({})).toThrow(
    'REDIS_ADDR is missing; STRAPI_URL is missing; CATALOG_READ_TOKEN is missing; CATALOG_NOTICE_KEY is missing',
  );
});

test('a wrong value is an error that does not show it', () => {
  for (const [name, value] of [
    ['REDIS_ADDR', 'redis'],
    ['REDIS_ADDR', 'redis:x'],
    ['STRAPI_URL', 'catalog-cms:1337'],
    ['HTTP_PORT', '70000'],
    ['LOG_LEVEL', 'loud'],
    ['CATALOG_READ_TOKEN', 'too-short'],
  ]) {
    expect(() => loadConfig({ ...ENV, [name]: value })).toThrow(new Error(`Configuration: ${name} is not valid`));
  }
});
