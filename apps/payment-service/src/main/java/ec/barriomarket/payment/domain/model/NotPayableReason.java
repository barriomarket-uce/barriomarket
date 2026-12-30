package ec.barriomarket.payment.domain.model;

public enum NotPayableReason {
    CANCELLED,
    REJECTED,
    ALREADY_PAID,
    NOTHING_TO_PAY
}
