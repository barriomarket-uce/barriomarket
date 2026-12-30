import type { RedisAddress } from './adapters/redis/redis-cache.js';

export interface Config {
  httpPort: number;
  grpcPort: number;
  logLevel: string;
  redis: RedisAddress;
  strapiUrl: string;
  readToken: string;
  noticeKey: string;
}

type Environment = Readonly<Record<string, string | undefined>>;
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];
const MIN_SECRET_LENGTH = 32;

/** Reads the environment. The addresses and the secrets have no defaults, so a missing Secret stops the service. */
export function loadConfig(env: Environment): Config {
  const problems: string[] = [];
  const read = <Value>(name: string, parse: (value: string) => Value | undefined, fallback?: string): Value => {
    const text = env[name]?.trim() || fallback;
    const value = text === undefined ? undefined : parse(text);
    // Without the value: it can be a secret
    if (value === undefined) problems.push(text === undefined ? `${name} is missing` : `${name} is not valid`);
    return value as Value;
  };
  const port = (text: string) => (/^\d{1,5}$/.test(text) && Number(text) <= 65_535 ? Number(text) : undefined);
  const secret = (text: string) => (text.length >= MIN_SECRET_LENGTH ? text : undefined);

  const config: Config = {
    httpPort: read('HTTP_PORT', port, '8080'),
    grpcPort: read('GRPC_PORT', port, '9090'),
    logLevel: read('LOG_LEVEL', (text) => LOG_LEVELS.find((level) => level === text.toLowerCase()), 'info'),
    redis: read('REDIS_ADDR', (text) => {
      const [host, number, ...rest] = text.split(':');
      const parsed = port(number ?? '');
      return host && parsed && rest.length === 0 ? { host, port: parsed } : undefined;
    }),
    strapiUrl: read('STRAPI_URL', (text) => (/^https?:\/\//.test(text) && URL.canParse(text) ? text : undefined)),
    readToken: read('CATALOG_READ_TOKEN', secret),
    noticeKey: read('CATALOG_NOTICE_KEY', secret),
  };
  if (problems.length > 0) throw new Error(`Configuration: ${problems.join('; ')}`);
  return config;
}
