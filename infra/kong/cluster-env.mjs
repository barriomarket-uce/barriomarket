// Settings of Kong itself (env of the chart), read from the values of the cluster so that the local
// gateways, scripts/academy/test-kong-gateway.mjs and the web profile of Compose, run with the same ones.
// No YAML parser: the Compose container has no node_modules. env holds one plain scalar per line.
import { readFileSync } from 'node:fs';

const KONG_VALUES = new URL('../helm/values/academy/kong.yaml', import.meta.url);

/** The settings of the cluster that change how a request or a response is handled. */
const SHARED = ['router_flavor', 'headers', 'untrusted_lua_sandbox_requires'];

/** KONG_* variables with the values of the cluster. Fails when one is missing instead of using a default. */
export function clusterKongEnv(yaml = readFileSync(KONG_VALUES, 'utf8')) {
  return Object.fromEntries(
    SHARED.map((name) => {
      const value = new RegExp(`^ {2}${name}: (?:"([^"\\n]*)"|([^"#\\s]+))\\r?$`, 'm').exec(yaml);
      if (!value) throw new Error(`env.${name} is not set in kong.yaml`);
      return [`KONG_${name.toUpperCase()}`, value[1] ?? value[2]];
    }),
  );
}
