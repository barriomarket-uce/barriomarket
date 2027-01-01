import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { digitsOf, groupDigits, isCvc, isTestCard, mayBeTestCard, parseExpiry, SAMPLE, TEST_CARDS } from './test-cards';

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

test.each([['1240', '12/40'], ['12/40', '12/40'], ['12 / 40', '12/40'], ['0129', '01/29'], ['1340', undefined], ['0040', undefined], ['12/2040', undefined], ['', undefined]])(
  'the expiry "%s" is %s',
  (text, expiry) => expect(parseExpiry(text)).toBe(expiry),
);

test('the rest of a card', () => {
  expect(['123', '000'].every(isCvc)).toBe(true);
  expect(['12', '1234', '12a', ''].some(isCvc)).toBe(false);
  expect(groupDigits('4242424242424242')).toBe('4242 4242 4242 4242');
  expect(digitsOf('12-3 4')).toBe('1234');
  expect(parseExpiry(SAMPLE.expiry) === SAMPLE.expiry && isCvc(SAMPLE.cvc)).toBe(true);
});
