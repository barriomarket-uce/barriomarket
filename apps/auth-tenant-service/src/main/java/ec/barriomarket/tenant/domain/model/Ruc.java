package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.exception.InvalidRucException;

/**
 * Registro Único de Contribuyentes of Ecuador: 13 digits. The first two are the province (01-24, or
 * 30 for Ecuadorians abroad) and the third gives the taxpayer type and the check rule:
 * <ul>
 *   <li>0-5, natural person: modulo 10 over the first 10 digits (the cédula). Coefficients
 *       2,1,2,1,2,1,2,1,2 on the first 9; a product above 9 loses 9; the check digit (10th) is
 *       (10 - sum mod 10) mod 10. Suffix (digits 11-13) 001.</li>
 *   <li>9, private company: modulo 11 with coefficients 4,3,2,7,6,5,4,3,2 on the first 9 digits;
 *       check digit (10th) = 11 - sum mod 11, where 11 means 0 and 10 is never valid. Suffix (digits
 *       11-13) not 000.</li>
 *   <li>6, public entity: modulo 11 with coefficients 3,2,7,6,5,4,3,2 on the first 8 digits; the
 *       check digit is the 9th. Suffix (digits 10-13) not 0000.</li>
 * </ul>
 * Third digits 7 and 8 are not assigned and are rejected.
 */
public record Ruc(String value, RucType type) {

    private static final int[] PRIVATE_COEFFICIENTS = {4, 3, 2, 7, 6, 5, 4, 3, 2};
    private static final int[] PUBLIC_COEFFICIENTS = {3, 2, 7, 6, 5, 4, 3, 2};

    public Ruc {
        if (value == null || type == null || parse(value) != type) {
            throw new InvalidRucException("Invalid RUC: " + value);
        }
    }

    /** Validates and classifies a RUC; throws {@link InvalidRucException} with the reason. */
    public static Ruc of(String value) {
        return new Ruc(value, parse(value));
    }

    private static RucType parse(String value) {
        if (value == null || !value.matches("\\d{13}")) {
            throw new InvalidRucException("A RUC has exactly 13 digits");
        }
        int[] d = value.chars().map(c -> c - '0').toArray();
        int province = d[0] * 10 + d[1];
        if (!(province >= 1 && province <= 24) && province != 30) {
            throw new InvalidRucException("Invalid RUC province code: " + value.substring(0, 2));
        }
        int third = d[2];
        if (third <= 5) {
            requireValid(naturalCheckDigit(d) == d[9], "Invalid check digit for a natural person RUC");
            requireValid(value.endsWith("001"), "A natural person RUC ends in 001");
            return RucType.NATURAL_PERSON;
        }
        if (third == 9) {
            requireValid(modulo11CheckDigit(d, PRIVATE_COEFFICIENTS) == d[9],
                    "Invalid check digit for a private company RUC");
            requireValid(!value.endsWith("000"), "A private company RUC cannot end in 000");
            return RucType.PRIVATE_COMPANY;
        }
        if (third == 6) {
            requireValid(modulo11CheckDigit(d, PUBLIC_COEFFICIENTS) == d[8],
                    "Invalid check digit for a public entity RUC");
            requireValid(!value.endsWith("0000"), "A public entity RUC cannot end in 0000");
            return RucType.PUBLIC_ENTITY;
        }
        throw new InvalidRucException("Invalid RUC taxpayer type (third digit " + third + ")");
    }

    private static int naturalCheckDigit(int[] d) {
        int sum = 0;
        for (int i = 0; i < 9; i++) {
            int product = d[i] * (i % 2 == 0 ? 2 : 1);
            sum += product > 9 ? product - 9 : product;
        }
        return (10 - sum % 10) % 10;
    }

    /** -1 when the remainder gives 10, which no digit can match. */
    private static int modulo11CheckDigit(int[] d, int[] coefficients) {
        int sum = 0;
        for (int i = 0; i < coefficients.length; i++) {
            sum += d[i] * coefficients[i];
        }
        int check = 11 - sum % 11;
        if (check == 11) {
            return 0;
        }
        return check == 10 ? -1 : check;
    }

    private static void requireValid(boolean condition, String message) {
        if (!condition) {
            throw new InvalidRucException(message);
        }
    }

    @Override
    public String toString() {
        return value;
    }
}
