package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.exception.InvalidRucException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RucTest {

    @ParameterizedTest
    @ValueSource(strings = {"1710034065001", "0912345675001", "0600000012001", "3000000012001"})
    void acceptsNaturalPersonRucs(String value) {
        assertThat(Ruc.of(value).type()).isEqualTo(RucType.NATURAL_PERSON);
    }

    @ParameterizedTest
    @ValueSource(strings = {"1790011674001", "0992765437001", "1791234561001", "1793000010001"})
    void acceptsPrivateCompanyRucs(String value) {
        assertThat(Ruc.of(value).type()).isEqualTo(RucType.PRIVATE_COMPANY);
    }

    @ParameterizedTest
    @ValueSource(strings = {"1760013210001", "1760000230001"})
    void acceptsPublicEntityRucs(String value) {
        assertThat(Ruc.of(value).type()).isEqualTo(RucType.PUBLIC_ENTITY);
    }

    @ParameterizedTest(name = "{0}: {1}")
    @CsvSource({
            // natural person
            "1710034064001, Invalid check digit for a natural person RUC",
            "1710034065000, A natural person RUC ends in 001",
            "1710034065002, A natural person RUC ends in 001",
            // private company
            "1790011675001, Invalid check digit for a private company RUC",
            "1790011674000, A private company RUC cannot end in 000",
            // public entity
            "1760013220001, Invalid check digit for a public entity RUC",
            "1760013210000, A public entity RUC cannot end in 0000",
            // province and taxpayer type
            "0010034065001, Invalid RUC province code: 00",
            "2510034065001, Invalid RUC province code: 25",
            "1770011674001, Invalid RUC taxpayer type (third digit 7)",
            "1780011674001, Invalid RUC taxpayer type (third digit 8)",
            // format
            "171003406500, A RUC has exactly 13 digits",
            "17100340650011, A RUC has exactly 13 digits",
            "17100340650A1, A RUC has exactly 13 digits"
    })
    void rejectsInvalidRucs(String value, String reason) {
        assertThatThrownBy(() -> Ruc.of(value)).isInstanceOf(InvalidRucException.class).hasMessage(reason);
    }

    @ParameterizedTest
    @NullAndEmptySource
    void rejectsMissingRuc(String value) {
        assertThatThrownBy(() -> Ruc.of(value)).isInstanceOf(InvalidRucException.class);
    }

    @Test
    void privateCompanyWithRemainderOneIsNeverValid() {
        // a weighted sum with remainder 1 gives check digit 10, which no digit matches
        int[] coefficients = {4, 3, 2, 7, 6, 5, 4, 3, 2};
        String prefix = findPrefixWithRemainder(coefficients, 1);
        for (int digit = 0; digit <= 9; digit++) {
            String candidate = prefix + digit + "001";
            assertThatThrownBy(() -> Ruc.of(candidate)).isInstanceOf(InvalidRucException.class);
        }
    }

    @Test
    void privateCompanyWithRemainderZeroHasCheckDigitZero() {
        String prefix = findPrefixWithRemainder(new int[]{4, 3, 2, 7, 6, 5, 4, 3, 2}, 0);
        assertThat(Ruc.of(prefix + "0001").type()).isEqualTo(RucType.PRIVATE_COMPANY);
    }

    @Test
    void restoringWithTheWrongTypeIsRejected() {
        assertThatThrownBy(() -> new Ruc("1790011674001", RucType.PUBLIC_ENTITY))
                .isInstanceOf(InvalidRucException.class);
        assertThat(new Ruc("1790011674001", RucType.PRIVATE_COMPANY)).isEqualTo(Ruc.of("1790011674001"));
        assertThat(Ruc.of("1790011674001")).hasToString("1790011674001");
    }

    /** First 9-digit private company prefix (province 17, third digit 9) whose weighted sum has the remainder. */
    private static String findPrefixWithRemainder(int[] coefficients, int remainder) {
        for (int n = 0; n < 1_000_000; n++) {
            String prefix = "179" + String.format("%06d", n);
            int sum = 0;
            for (int i = 0; i < 9; i++) {
                sum += (prefix.charAt(i) - '0') * coefficients[i];
            }
            if (sum % 11 == remainder) {
                return prefix;
            }
        }
        throw new AssertionError("no prefix");
    }
}
