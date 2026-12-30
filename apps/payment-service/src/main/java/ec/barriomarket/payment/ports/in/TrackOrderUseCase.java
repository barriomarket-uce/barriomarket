package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.PayableOrder;

/** Keeps the copy of an order up to date. Closing an order that was charged starts its refund. */
public interface TrackOrderUseCase {

    /**
     * @param reported what one event says about the order
     * @return false if it changed nothing: a repeated or late event
     */
    boolean track(PayableOrder reported);
}
