// Writes the files of the local Kong (web profile of Compose): kong.json, with the routes of the cluster and
// the token issuer, and kong.env, with the settings of infra/helm/values/academy/kong.yaml. It runs once per
// "up", after the issuer has created its key pair. start.sh reloads Kong when they change.
//   node render-config.mjs <public key PEM> <output directory>
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clusterKongEnv } from '../../../infra/kong/cluster-env.mjs';
import { declarativeConfig, ROUTES } from '../../../infra/kong/declarative-config.mjs';

const [publicKeyFile, outputDir] = process.argv.slice(2);
const { TOKEN_ISSUER, API_CLIENT_ID, ADMIN_CLIENT_ID } = process.env;

const config = declarativeConfig({
  // Every container listens on 8080, as in the cluster
  upstreams: Object.fromEntries(ROUTES.map(({ service }) => [service, `http://${service}:8080`])),
  issuer: TOKEN_ISSUER,
  publicKey: readFileSync(publicKeyFile, 'utf8'),
  apiClientId: API_CLIENT_ID,
  adminClientId: ADMIN_CLIENT_ID,
  // Stands for https://cognito-idp.<region>.amazonaws.com/, so it has no plugins of ours. Behind Kong, any
  // address that reaches the web also reaches the sign-in.
  extraServices: () => [
    { name: 'token-issuer', url: 'http://token-issuer:8080', routes: [{ name: 'token-issuer', paths: ['/dev/cognito/'] }] },
  ],
});

/** A running Kong may be reading the file: it sees the old one or the new one, never a part. */
function replaceFile(name, text) {
  const temporary = join(outputDir, `${name}.tmp`);
  writeFileSync(temporary, text);
  renameSync(temporary, join(outputDir, name));
}

const env = Object.entries(clusterKongEnv()).map(([name, value]) => `export ${name}='${value}'\n`);
replaceFile('kong.env', env.join(''));
replaceFile('kong.json', JSON.stringify(config, null, 2));
console.log(`Kong configuration written: ${config.services.map(({ name }) => name).join(', ')}`);
