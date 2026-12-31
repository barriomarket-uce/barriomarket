package ec.barriomarket.order.ports.in;

public interface SettlePaymentUseCase {

    /** It can be repeated: after an exception it must be, because the units may be sold and the order not PAID. */
    SettlementResult settle(SettlePaymentCommand command);
}
