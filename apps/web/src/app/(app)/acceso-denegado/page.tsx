import type { Metadata } from 'next';
import { Denied } from './denied';

export const metadata: Metadata = { title: 'Acceso denegado' };

export default function DeniedPage() {
  return <Denied />;
}
