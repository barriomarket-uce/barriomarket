/** Whole cents. Every sum happens here, so no total ever carries a floating point error. */
export type Cents = number;

/** Amount of the API: a decimal string with 2 digits, such as "10.50". */
export function parseAmount(text: string): Cents {
  const match = /^(\d{1,12})\.(\d{2})$/.exec(text);
  if (!match) throw new Error(`Not an amount: ${text}`);
  return Number(match[1]) * 100 + Number(match[2]);
}

/** Number with 2 decimals, as the API receives it. The nearest double of n/100 is always written with 2 digits. */
export function toAmount(cents: Cents): number {
  return cents / 100;
}

/** "$1.234,50", as in Ecuador. Written here because the es-EC data changes between browsers. */
export function formatMoney(cents: Cents): string {
  const whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+$)/g, '.');
  return `$${whole},${String(cents % 100).padStart(2, '0')}`;
}
