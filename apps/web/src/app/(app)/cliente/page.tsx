import type { Metadata } from 'next';
import { StoresScreen } from '../../../customer/stores-screen';

export const metadata: Metadata = { title: 'Tiendas' };

export default function StoresPage() {
  return <StoresScreen />;
}
