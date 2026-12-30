package ec.barriomarket.payment.domain.model;

import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;

/** The user who placed an order (the claim sub of the token). */
public record CustomerId(String value) {

    public static final int MAX_LENGTH = 64;

    public CustomerId {
        if (value == null || value.isBlank() || value.length() > MAX_LENGTH) {
            throw new InvalidPaymentDataException("The customer id is not valid");
        }
    }

    @Override
    public String toString() {
        return value;
    }
}
