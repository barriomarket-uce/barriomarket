import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

const PROJECT = join(import.meta.dirname, '../..');
const REPOSITORY = join(PROJECT, '../..');
export const DEMO_TENANT_ID = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90';
export const READ_TOKEN = randomBytes(24).toString('hex');
export const NOTICE_KEY = randomBytes(24).toString('hex');
const ADMIN = { email: 'admin@barriomarket.test', password: `Aa1-${randomBytes(12).toString('hex')}` };

/** The database of Compose: the same image, the schemas of infra/sql and the development passwords. */
export async function startDatabase(): Promise<StartedTestContainer> {
  const lf = (path: string) => readFileSync(join(REPOSITORY, path), 'utf8').replaceAll('\r\n', '\n');
  return new GenericContainer('postgis/postgis:16-3.5-alpine')
    .withEnvironment({ POSTGRES_DB: 'barriomarket', POSTGRES_USER: 'bm_admin', POSTGRES_PASSWORD: 'bm-local-admin' })
    .withCopyContentToContainer([
      { content: lf('infra/sql/bm-schemas.sql'), target: '/schemas/bm-schemas.sql' },
      { content: lf('deploy/compose/init/01-schemas.sh'), target: '/docker-entrypoint-initdb.d/20-bm-schemas.sh', mode: 0o755 },
    ])
    .withExposedPorts(5432)
    // The first one is the server that runs the scripts above
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
}

export async function query<Row extends object>(database: StartedTestContainer, sql: string, values: unknown[] = []): Promise<Row[]> {
  const client = new Client({
    host: database.getHost(),
    port: database.getMappedPort(5432),
    database: 'barriomarket',
    user: 'bm_admin',
    password: 'bm-local-admin',
  });
  await client.connect();
  try {
    return (await client.query(sql, values)).rows as Row[];
  } finally {
    await client.end();
  }
}

/** An uploads folder that outlives the process, as the volume does. */
export function publicFolder(): { path: string; remove(): void } {
  const path = mkdtempSync(join(tmpdir(), 'catalog-cms-'));
  mkdirSync(join(path, 'uploads'));
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) };
}

export interface StrapiOptions {
  database: StartedTestContainer;
  publicDir: string;
  env?: Record<string, string | undefined>;
}

const SECRETS = Object.fromEntries(
  ['APP_KEYS', 'API_TOKEN_SALT', 'ADMIN_JWT_SECRET', 'TRANSFER_TOKEN_SALT', 'ENCRYPTION_KEY'].map((name) => [
    name,
    randomBytes(16).toString('hex'),
  ]),
);

/** The built application, as the image runs it. */
export class StrapiProcess {
  private output = '';
  private readonly exited: Promise<number | null>;

  private constructor(
    private readonly child: ChildProcess,
    readonly url: string,
  ) {
    child.stdout?.on('data', (chunk) => (this.output += chunk));
    child.stderr?.on('data', (chunk) => (this.output += chunk));
    this.exited = new Promise((resolve) => child.once('exit', resolve));
  }

  static async spawn({ database, publicDir, env = {} }: StrapiOptions): Promise<StrapiProcess> {
    const port = await freePort();
    const child = spawn(process.execPath, ['node_modules/@strapi/strapi/bin/strapi.js', 'start'], {
      cwd: PROJECT,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        STRAPI_TELEMETRY_DISABLED: 'true',
        STRAPI_DISABLE_EE: 'true',
        NO_COLOR: '1',
        HOST: '127.0.0.1',
        PORT: String(port),
        PUBLIC_DIR: publicDir,
        DB_HOST: database.getHost(),
        DB_PORT: String(database.getMappedPort(5432)),
        DB_NAME: 'barriomarket',
        DB_USER: 'svc_catalog',
        DB_PASSWORD: 'dev_catalog',
        DB_SSL: 'false',
        ADMIN_EMAIL: ADMIN.email,
        ADMIN_PASSWORD: ADMIN.password,
        DEMO_TENANT_ID,
        // Nobody listens there: the notices of the tests that do not look at them are lost
        CATALOG_SERVICE_URL: 'http://127.0.0.1:9',
        CATALOG_READ_TOKEN: READ_TOKEN,
        CATALOG_NOTICE_KEY: NOTICE_KEY,
        ...SECRETS,
        ...env,
      },
    });
    return new StrapiProcess(child, `http://127.0.0.1:${port}`);
  }

  static async start(options: StrapiOptions): Promise<StrapiProcess> {
    const strapi = await StrapiProcess.spawn(options);
    await strapi.until(async () => (await fetch(`${strapi.url}/_health`).catch(() => null))?.status === 204);
    return strapi;
  }

  get log(): string {
    return this.output;
  }

  waitForLog(text: string): Promise<void> {
    return this.until(() => this.output.includes(text));
  }

  waitForExit(): Promise<number | null> {
    return this.exited;
  }

  /** No warning: nothing is closed and no transaction is committed. */
  async kill(): Promise<void> {
    this.child.kill('SIGKILL');
    await this.exited;
  }

  private async until(condition: () => boolean | Promise<boolean>): Promise<void> {
    const deadline = Date.now() + 90_000;
    while (!(await condition())) {
      if (this.child.exitCode !== null || Date.now() > deadline) throw new Error(`Strapi is not ready:\n${this.output}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('No port'))));
    });
  });
}

export interface PanelResponse {
  status: number;
  // The answers of the panel have no published types
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

/** The requests that the panel makes, after its sign-in. */
export class Panel {
  private constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  static async signIn({ url }: StrapiProcess): Promise<Panel> {
    const response = await fetch(`${url}/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ADMIN),
    });
    if (!response.ok) throw new Error(`Sign-in: ${response.status}`);
    const { data } = (await response.json()) as { data: { token: string } };
    return new Panel(url, data.token);
  }

  async request(method: string, path: string, body?: unknown): Promise<PanelResponse> {
    const form = body instanceof FormData;
    const response = await fetch(`${this.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(form || body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }

  private static path(type: string, rest = ''): string {
    return `/content-manager/collection-types/api::${type}.${type}${rest}`;
  }

  async find(type: string, field: string, value: string): Promise<Record<string, unknown> & { documentId: string }> {
    const { body } = await this.request('GET', Panel.path(type, `?filters[${field}][$eq]=${encodeURIComponent(value)}`));
    if (body.results?.length !== 1) throw new Error(`${type} ${value}: ${JSON.stringify(body)}`);
    return body.results[0];
  }

  /** One document with its relations and components, as the edit view loads it. */
  async read(type: string, documentId: string, status = 'draft') {
    return (await this.request('GET', Panel.path(type, `/${documentId}?status=${status}`))).body.data;
  }

  create(type: string, data: object): Promise<PanelResponse> {
    return this.request('POST', Panel.path(type), data);
  }

  update(type: string, documentId: string, data: object): Promise<PanelResponse> {
    return this.request('PUT', Panel.path(type, `/${documentId}`), data);
  }

  publish(type: string, documentId: string, data: object = {}): Promise<PanelResponse> {
    return this.request('POST', Panel.path(type, `/${documentId}/actions/publish`), data);
  }

  unpublish(type: string, documentId: string): Promise<PanelResponse> {
    return this.request('POST', Panel.path(type, `/${documentId}/actions/unpublish`), {});
  }

  bulkPublish(type: string, documentIds: string[]): Promise<PanelResponse> {
    return this.request('POST', Panel.path(type, '/actions/bulkPublish'), { documentIds });
  }

  clone(type: string, documentId: string, data: object): Promise<PanelResponse> {
    return this.request('POST', Panel.path(type, `/clone/${documentId}`), data);
  }

  delete(type: string, documentId: string): Promise<PanelResponse> {
    return this.request('DELETE', Panel.path(type, `/${documentId}`));
  }
}
