/** Headers that Kong writes from the claims of the token, over any value of the client (ADR-010, ADR-014). */
const GATEWAY_HEADERS = new Set(['x-tenant-id', 'x-user-id', 'x-user-groups', 'x-user-scope']);

/**
 * The same document without the headers that Kong writes. The services declare them as required, and
 * "Try it out" would not send a request until someone fills them in. Only what the page shows changes: the
 * published openapi.yaml is the one of the service.
 */
export function withoutGatewayHeaders(spec) {
  const shared = spec.components?.parameters ?? {};
  const isKept = (parameter) => {
    const { in: place, name } = parameter.$ref ? (shared[parameter.$ref.split('/').pop()] ?? {}) : parameter;
    return !(place === 'header' && GATEWAY_HEADERS.has(name.toLowerCase()));
  };
  const clean = (item) => (Array.isArray(item?.parameters) ? { ...item, parameters: item.parameters.filter(isKept) } : item);
  const paths = Object.entries(spec.paths ?? {}).map(([path, item]) => [
    path,
    clean(Object.fromEntries(Object.entries(item).map(([key, value]) => [key, key === 'parameters' ? value : clean(value)]))),
  ]);
  return { ...spec, paths: Object.fromEntries(paths) };
}
