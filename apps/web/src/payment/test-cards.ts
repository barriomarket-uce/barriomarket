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
export const SAMPLE = { expiry: '12/40', cvc: '123' } as const;

export const digitsOf = (text: string): string => text.replace(/\D/g, '');

export const isTestCard = (text: string): boolean => TEST_CARDS.some(({ number }) => number === digitsOf(text));

/** What is written so far can still become the number of a test card. */
export const mayBeTestCard = (text: string): boolean => TEST_CARDS.some(({ number }) => number.startsWith(digitsOf(text)));

/** "4242 4242 4242 4242" */
export const groupDigits = (number: string): string => number.replace(/(\d{4})(?=\d)/g, '$1 ');

/** "1240" and "12 / 40" are "12/40". Undefined when it is not a month. The service says whether it is over: its clock is right. */
export function parseExpiry(text: string): string | undefined {
  const digits = digitsOf(text);
  return /^(0[1-9]|1[0-2])\d{2}$/.test(digits) ? `${digits.slice(0, 2)}/${digits.slice(2)}` : undefined;
}

export const isCvc = (text: string): boolean => /^\d{3}$/.test(text);
