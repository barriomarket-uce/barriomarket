/** Longest productId that the orders accept. */
export const MAX_SKU_LENGTH = 64;

export function slugProblem(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value)
    ? undefined
    : 'Solo admite minúsculas, números y guiones. Ejemplo: la-espiga.';
}

/** Lower case only: the same UUID in upper case would not look like a duplicate. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
}

export function tenantIdProblem(value: unknown): string | undefined {
  return isUuid(value) ? undefined : 'Debe ser un UUID en minúsculas.';
}

export function skuProblem(value: unknown): string | undefined {
  if (typeof value !== 'string' || value !== value.trim()) return 'No puede empezar ni terminar con espacios.';
  return value.length <= MAX_SKU_LENGTH ? undefined : `Admite ${MAX_SKU_LENGTH} caracteres como máximo.`;
}
