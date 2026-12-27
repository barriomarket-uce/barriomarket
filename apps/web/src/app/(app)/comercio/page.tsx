import type { Metadata } from 'next';
import { BoardScreen } from '../../../merchant/board-screen';

export const metadata: Metadata = { title: 'Pedidos del comercio' };

export default function BoardPage() {
  return <BoardScreen />;
}
