/** An amount in USD as text with 2 decimals, the format of the orders. */
export function toMoney(value: unknown): string {
  const amount = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) throw new Error(`Not an amount: ${String(value)}`);
  return amount.toFixed(2);
}
