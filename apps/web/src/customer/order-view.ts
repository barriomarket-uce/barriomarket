import { deliveryStep, statusView } from '../orders/order-status';

/** CUS-11 until the store answers, CUS-12 until it is delivered, and CUS-15 after that or when the user asks for it. */
export type OrderView = 'waiting' | 'map' | 'detail';

export function orderView(status: string, wantsDetail: boolean): OrderView {
  if (statusView(status).phase === 'waiting') return 'waiting';
  return deliveryStep(status) === undefined || wantsDetail ? 'detail' : 'map';
}
