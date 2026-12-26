import type { Metadata } from 'next';
import { ZoneHome } from '../../../session/zone-home';

export const metadata: Metadata = { title: 'Comercio' };

export default function MerchantPage() {
  return <ZoneHome />;
}
