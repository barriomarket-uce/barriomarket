import { fireEvent, render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { ProductPhoto } from './product-photo';

const photo = () => document.querySelector('img');
const drawing = () => document.querySelector('svg[data-fallback]');
const URL_A = '/api/v1/catalog/photos/a.webp?v=1';

test('a photo is loaded when it is near, in a box that already has its size', () => {
  render(<ProductPhoto url={URL_A} />);
  expect(photo()).toHaveAttribute('src', `${window.location.origin}${URL_A}`);
  expect(photo()).toHaveAttribute('loading', 'lazy');
  expect(photo()).toHaveAttribute('width', '88');
  expect(photo()).toHaveAttribute('height', '88');
  // The name of the product is next to it
  expect(photo()).toHaveAttribute('alt', '');
});

test('a photo that fails, and a product without one, have the same drawing in the same box', () => {
  const { rerender } = render(<ProductPhoto url={URL_A} />);
  const box = photo()?.getAttribute('class');
  fireEvent.error(photo() as HTMLImageElement);
  expect(photo()).toBeNull();
  const failed = drawing()?.outerHTML;
  expect(drawing()?.getAttribute('class')).toBe(box);
  // Another photo has its chance
  rerender(<ProductPhoto url={URL_A.replace('v=1', 'v=2')} />);
  expect(photo()).not.toBeNull();
  rerender(<ProductPhoto />);
  expect(drawing()?.outerHTML).toBe(failed);
});
