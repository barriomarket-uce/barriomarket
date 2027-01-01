/** What the user writes. It lives in the fields of the form and in the body of one request, and nowhere else. */
export interface Card {
  /** 16 digits */
  number: string;
  /** MM/YY */
  expiry: string;
  cvc: string;
}

/** The cards of payment-service. They are public: no bank gives these numbers to anybody. */
export const TEST_CARDS = [
  { number: '4242424242424242', result: 'Se aprueba' },
  { number: '4000000000000002', result: 'Se rechaza' },
  { number: '4000000000009995', result: 'No tiene fondos' },
  { number: '4000000000000119', result: 'Cobra, pero tarda en responder' },
] as const;

/** Any future date and any three digits work with a test card. */
export const SAMPLE = { month: '12', year: '2040', cvc: '123' } as const;

export const MONTHS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));

export const digitsOf = (text: string): string => text.replace(/\D/g, '');

export const isTestCard = (text: string): boolean => TEST_CARDS.some(({ number }) => number === digitsOf(text));

/** What is written so far can still become the number of a test card. */
export const mayBeTestCard = (text: string): boolean => TEST_CARDS.some(({ number }) => number.startsWith(digitsOf(text)));

/** "4242 4242 4242 4242" */
export const groupDigits = (number: string): string => number.replace(/(\d{4})(?=\d)/g, '$1 ');

/** From this year, and always with the one of the sample. */
export function expiryYears(now: Date): string[] {
  const first = now.getFullYear();
  const last = Math.max(first + 10, Number(SAMPLE.year));
  return Array.from({ length: last - first + 1 }, (_, index) => String(first + index));
}

/** A card is valid until its month ends. The service has the last word: the clock of the device can be wrong. */
export const isOver = (month: string, year: string, now: Date): boolean =>
  Number(year) * 12 + Number(month) < now.getFullYear() * 12 + now.getMonth() + 1;

/** "12" and "2040" are "12/40", as the API wants it. */
export const expiryOf = (month: string, year: string): string => `${month}/${year.slice(-2)}`;

export const isCvc = (text: string): boolean => /^\d{3}$/.test(text);
