import { randomInt } from 'node:crypto';

const PRIVATE_COEFFICIENTS = [4, 3, 2, 7, 6, 5, 4, 3, 2];

/**
 * Check digit of a private company RUC (third digit 9): modulo 11 over the first 9 digits; 11 means
 * 0 and 10 has no valid digit (undefined). Same rule as Ruc in auth-tenant-service.
 */
export function privateCompanyCheckDigit(firstNine: string): number | undefined {
  const sum = PRIVATE_COEFFICIENTS.reduce((acc, coefficient, i) => acc + Number(firstNine[i]) * coefficient, 0);
  const check = 11 - (sum % 11);
  if (check === 11) return 0;
  return check === 10 ? undefined : check;
}

/** A random valid private company RUC of Pichincha (17 9 ...), so every E2E run registers a new one. */
export function randomPrivateCompanyRuc(): string {
  for (;;) {
    const firstNine = `179${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
    const check = privateCompanyCheckDigit(firstNine);
    if (check !== undefined) return `${firstNine}${check}001`;
  }
}
