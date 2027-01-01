import type { Metadata } from 'next';
import { ProductsScreen } from '../../../../merchant/products-screen';

export const metadata: Metadata = { title: 'Productos del comercio' };

export default function ProductsPage() {
  return <ProductsScreen />;
}
