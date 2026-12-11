import { describe, expect, it } from 'vitest';
import { privateCompanyCheckDigit, randomPrivateCompanyRuc } from './ruc.js';

describe('RUC helpers', () => {
  it('computes the check digit of known private company RUCs', () => {
    for (const ruc of ['1790011674001', '0992765437001', '1791234561001', '1793000010001']) {
      expect(privateCompanyCheckDigit(ruc.slice(0, 9))).toBe(Number(ruc[9]));
    }
  });

  it('generates valid private company RUCs', () => {
    for (let i = 0; i < 200; i++) {
      const ruc = randomPrivateCompanyRuc();
      expect(ruc).toMatch(/^179\d{7}001$/);
      expect(privateCompanyCheckDigit(ruc.slice(0, 9))).toBe(Number(ruc[9]));
    }
  });
});
