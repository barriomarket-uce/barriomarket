/** The columns are numeric(10,2). */
const MAX_AMOUNT = 99_999_999.99;

/** US dollars with 2 decimals at most. PostgreSQL would round the rest without a warning. */
function amountProblem(value: unknown): string | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return 'Debe ser un número.';
  const text = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return 'Debe ser un número.';
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return 'Admite 2 decimales como máximo.';
  if (Number(text) > MAX_AMOUNT) return 'Es demasiado alto.';
  return undefined;
}

export function priceProblem(value: unknown): string | undefined {
  return amountProblem(value) ?? (Number(value) > 0 ? undefined : 'Debe ser mayor que 0.');
}

export function deliveryFeeProblem(value: unknown): string | undefined {
  return amountProblem(value) ?? (Number(value) >= 0 ? undefined : 'No puede ser negativo.');
}
