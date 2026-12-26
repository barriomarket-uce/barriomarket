import type { Metadata } from 'next';
import { ZoneHome } from '../../../session/zone-home';

export const metadata: Metadata = { title: 'Cliente' };

export default function CustomerPage() {
  return <ZoneHome />;
}
