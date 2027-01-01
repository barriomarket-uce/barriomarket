import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { digitsOf, groupDigits, expiryOf, expiryYears, isCvc, isOver, isTestCard, mayBeTestCard, MONTHS, SAMPLE, TEST_CARDS } from './test-cards';

test('the cards are the ones of the contract of payment-service', () => {
  const contract = readFileSync('../payment-service/openapi.yaml', 'utf8');
  const card = contract.slice(contract.indexOf('    TestCard:'), contract.indexOf('securitySchemes:'));
  expect(new Set(card.match(/\d{16}/g))).toEqual(new Set(TEST_CARDS.map(({ number }) => number)));
});

test.each(['4242424242424242', '4242 4242 4242 4242', '4242-4242-4242-4242', ' 4000 0000 0000 9995 '])('%s is a test card', (text) => {
  expect(isTestCard(text)).toBe(true);
  expect(mayBeTestCard(text)).toBe(true);
});

test.each(['', '4242', '4111111111111111', '4111 1111 1111 1111', '4111-1111-1111-1111', '42424242424242420'])('"%s" is not a test card', (text) =>
  expect(isTestCard(text)).toBe(false),
);

test('what is written so far', () => {
  expect(['', '4', '4242 4', '4000'].every(mayBeTestCard)).toBe(true);
  expect(['5', '41', '378282246310005'].some(mayBeTestCard)).toBe(false);
});

test('the months and the years that can be chosen', () => {
  expect([MONTHS[0], MONTHS[8], MONTHS.at(-1), MONTHS.length]).toEqual(['01', '09', '12', 12]);
  const years = expiryYears(new Date(2026, 11, 31));
  expect([years[0], years.at(-1), years.length]).toEqual(['2026', '2040', 15]);
  expect(expiryYears(new Date(2035, 0, 1)).at(-1)).toBe('2045');
});

test.each([['12', '2026', false], ['11', '2026', true], ['01', '2027', false], ['12', '2025', true]])('on December 31, 2026, %s/%s is over: %s', (month, year, over) =>
  expect(isOver(month, year, new Date(2026, 11, 31, 23, 59))).toBe(over),
);

test('the expiry goes as the contract says', () => {
  expect(expiryOf('01', '2029')).toBe('01/29');
  expect(expiryOf(SAMPLE.month, SAMPLE.year)).toBe('12/40');
});

test('the rest of a card', () => {
  expect(['123', '000'].every(isCvc)).toBe(true);
  expect(['12', '1234', '12a', ''].some(isCvc)).toBe(false);
  expect(groupDigits('4242424242424242')).toBe('4242 4242 4242 4242');
  expect(digitsOf('12-3 4')).toBe('1234');
  expect(isCvc(SAMPLE.cvc)).toBe(true);
});
