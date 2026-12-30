// Adds /docs/api to the export (REQ-21): Swagger UI with the openapi.yaml of every service, copied from its only
// source. It is outside Next.js, so no other page loads any of it. Run it after "next build" and before
// check-build.mjs and csp-hashes.mjs, which read every page of out/.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Services with an openapi.yaml. Also in the inputs of web:build (project.json) and in the Dockerfile. */
export const SERVICES = ['auth-tenant-service', 'catalog-service', 'inventory-service', 'order-command-service', 'order-query-service', 'payment-service', 'tracking-service'];
const FROM_SWAGGER_UI = [
  'swagger-ui.css',
  'swagger-ui-bundle.js',
  'swagger-ui-bundle.js.LICENSE.txt',
  'swagger-ui-standalone-preset.js',
  'swagger-ui-standalone-preset.js.LICENSE.txt',
  'favicon-32x32.png',
  'LICENSE',
  'NOTICE',
];
const OWN = ['init.js', 'gateway-headers.js', 'page.css'];

const APPS = fileURLToPath(new URL('../../', import.meta.url));
const SOURCE = join(APPS, 'web/api-docs');

export const specOf = (service) => join(APPS, service, 'openapi.yaml');

export function buildApiDocs(out) {
  const target = join(out, 'docs/api');
  const swaggerUi = dirname(createRequire(import.meta.url).resolve('swagger-ui-dist/package.json'));
  mkdirSync(target, { recursive: true });
  copyFileSync(join(SOURCE, 'api.html'), join(out, 'docs/api.html'));
  for (const name of OWN) copyFileSync(join(SOURCE, name), join(target, name));
  for (const name of FROM_SWAGGER_UI) {
    if (!name.endsWith('.js')) copyFileSync(join(swaggerUi, name), join(target, name));
    // The source maps are 2 MB and are not published: without this line, the browser tools ask for them
    else writeFileSync(join(target, name), readFileSync(join(swaggerUi, name), 'utf8').replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'));
  }
  for (const service of SERVICES) copyFileSync(specOf(service), join(target, `${service}.yaml`));
  writeFileSync(
    join(target, 'specs.json'),
    JSON.stringify(SERVICES.map((name) => ({ name, url: `/docs/api/${name}.yaml` }))),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  buildApiDocs(fileURLToPath(new URL('../out/', import.meta.url)));
  console.log(`API docs: /docs/api with ${SERVICES.length} services`);
}
