import type { Metadata } from 'next';
import { StoreScreen } from '../../../customer/store-screen';

export const metadata: Metadata = { title: 'Panadería La Espiga' };

export default function StorePage() {
  return <StoreScreen />;
}
