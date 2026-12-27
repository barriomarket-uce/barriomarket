import type { Order } from '../orders/order';
import { canDo, type StoreAction } from '../orders/order-status';
import { useObservable } from '../state/use-observable';
import { useMerchant } from './merchant';
import { failureText, isWorking, needsReview } from './store-actions';

/** What the user can do now with an order, and what happened with the last thing. order is the newest that is known. */
export function useStoreOrder(order: Order) {
  const { actions, roles } = useMerchant();
  const record = useObservable(actions).get(order.id);
  const isBusy = record !== undefined && isWorking(record, order);
  const mustReview = record !== undefined && needsReview(record);
  const { state } = record ?? {};
  const hasCourierLeft = state?.step === 'failed' && state.reason === 'trip-started';
  return {
    /** What is on its way */
    working: isBusy ? record.action : undefined,
    failure: record && failureText(record, order),
    mustReview,
    can: (action: StoreAction) => canDo(action, order, roles) && !mustReview && !(action === 'cancel' && hasCourierLeft),
    /** Something is on its way, or it is too early to repeat it */
    isDisabled: (action: StoreAction) => isBusy || (state?.step === 'failed' && state.waiting === true && record?.action === action),
  };
}
