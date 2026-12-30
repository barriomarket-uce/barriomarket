package ec.barriomarket.payment.domain.model;

import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;

import java.math.BigDecimal;
import java.util.regex.Pattern;

/** An amount with two decimals, as the orders have it: from 0.00 to 9999999999.99. */
public record Money(BigDecimal amount, String currency) {

    private static final int SCALE = 2;
    private static final Pattern FORMAT = Pattern.compile("\\d{1,10}\\.\\d{2}");
    private static final Pattern CURRENCY = Pattern.compile("[A-Z]{3}");

    public Money {
        if (amount == null || amount.signum() < 0 || amount.scale() != SCALE) {
            throw new InvalidPaymentDataException("The amount is not valid");
        }
        if (currency == null || !CURRENCY.matcher(currency).matches()) {
            throw new InvalidPaymentDataException("The currency is not valid");
        }
    }

    /** @param amount decimal string of an event, such as 12.50 */
    public static Money of(String amount, String currency) {
        if (amount == null || !FORMAT.matcher(amount).matches()) {
            throw new InvalidPaymentDataException("The amount is not valid");
        }
        return new Money(new BigDecimal(amount), currency);
    }

    public boolean isZero() {
        return amount.signum() == 0;
    }

    public String amountText() {
        return amount.toPlainString();
    }
}
