import { expect, test } from 'vitest';
import { orderView } from './order-view';
import { orderPath, wantsDetail } from './paths';

test.each([
  ['CREATED', 'waiting', 'waiting'],
  ['PAID', 'waiting', 'waiting'],
  ['ACCEPTED', 'map', 'detail'],
  ['READY_FOR_PICKUP', 'map', 'detail'],
  ['ASSIGNED', 'map', 'detail'],
  ['IN_TRANSIT', 'map', 'detail'],
  ['DELIVERED', 'detail', 'detail'],
  ['CANCELLED', 'detail', 'detail'],
  ['REJECTED', 'detail', 'detail'],
  ['SOMETHING_NEW', 'detail', 'detail'],
])('%s opens %s, and with the detail asked, %s', (status, normal, asked) => {
  expect(orderView(status, false)).toBe(normal);
  expect(orderView(status, true)).toBe(asked);
});

test('the address keeps the view', () => {
  const query = (path: string) => new URL(path, 'http://x').searchParams;
  expect(wantsDetail(query(orderPath('1', 'detail')))).toBe(true);
  expect(wantsDetail(query(orderPath('1')))).toBe(false);
});
