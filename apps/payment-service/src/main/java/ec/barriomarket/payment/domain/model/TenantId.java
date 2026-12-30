package ec.barriomarket.payment.domain.model;

import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;

/** The store of an order. */
public record TenantId(String value) {

    public static final int MAX_LENGTH = 64;

    public TenantId {
        if (value == null || value.isBlank() || value.length() > MAX_LENGTH) {
            throw new InvalidPaymentDataException("The tenant id is not valid");
        }
    }

    @Override
    public String toString() {
        return value;
    }
}
