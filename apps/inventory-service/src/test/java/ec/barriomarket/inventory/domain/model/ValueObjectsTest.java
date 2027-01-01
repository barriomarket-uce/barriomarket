package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Instant;
import java.util.List;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ValueObjectsTest {

    private static StockLine line(String sku, int quantity) {
        return new StockLine(new Sku(sku), quantity);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "1-1-1-1-1", "not-a-uuid", "0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90 "})
    void idsMustBeUuids(String value) {
        assertThatThrownBy(() -> OrderId.of(value)).isInstanceOf(InvalidStockRequestException.class)
                .hasMessage("order_id is not a UUID");
        assertThatThrownBy(() -> TenantId.of(value)).isInstanceOf(InvalidStockRequestException.class)
                .hasMessage("tenant_id is not a UUID");
    }

    @Test
    void idsAreEqualWhateverTheirCase() {
        assertThat(OrderId.of("0D7C5A2E-3F41-4B8E-9C6D-5E2F1A7B3C90"))
                .isEqualTo(OrderId.of("0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90"))
                .hasToString("0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90");
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "   ", "SKU\u0000", "SKU\nB", "12345678901234567890123456789012345678901234567890123456789012345"})
    void invalidSkus(String value) {
        assertThatThrownBy(() -> new Sku(value)).isInstanceOf(InvalidStockRequestException.class);
    }

    @Test
    void theCatalogAcceptsAnyOtherText() {
        assertThat(new Sku("Pan de yuca ñ/1")).hasToString("Pan de yuca ñ/1");
        assertThat(new Sku("x".repeat(64)).value()).hasSize(64);
    }

    @ParameterizedTest
    @ValueSource(ints = {0, -1, 10_000, Integer.MAX_VALUE})
    void quantitiesHaveLimits(int quantity) {
        assertThatThrownBy(() -> line("SKU-A", quantity)).isInstanceOf(InvalidStockRequestException.class);
    }

    @Test
    void anOrderHasFromOneToOneHundredDifferentProducts() {
        List<StockLine> most = IntStream.rangeClosed(1, 100).mapToObj(i -> line("SKU-" + i, 1)).toList();
        List<StockLine> tooMany = IntStream.rangeClosed(1, 101).mapToObj(i -> line("SKU-" + i, 1)).toList();

        assertThat(StockLines.of(most).values()).hasSize(100);
        assertThatThrownBy(() -> StockLines.of(tooMany)).isInstanceOf(InvalidStockRequestException.class);
        assertThatThrownBy(() -> StockLines.of(List.of())).isInstanceOf(InvalidStockRequestException.class);
        assertThatThrownBy(() -> StockLines.of(List.of(line("SKU-A", 1), line("SKU-A", 2))))
                .isInstanceOf(InvalidStockRequestException.class).hasMessage("The SKU SKU-A is repeated");
    }

    @Test
    void theOrderOfTheLinesDoesNotMatter() {
        assertThat(StockLines.of(List.of(line("SKU-B", 2), line("SKU-A", 1))))
                .isEqualTo(StockLines.of(List.of(line("SKU-A", 1), line("SKU-B", 2))))
                .isNotEqualTo(StockLines.of(List.of(line("SKU-A", 2), line("SKU-B", 1))));
    }

    @Test
    void shortagesListEveryProductThatFallsShort() {
        StockLines lines = StockLines.of(List.of(line("SKU-A", 3), line("SKU-B", 3), line("SKU-C", 1)));
        Instant now = Instant.now();

        assertThat(lines.shortagesIn(List.of(new StockLevel(new Sku("SKU-A"), 10, 7, false, now),
                new StockLevel(new Sku("SKU-B"), 10, 8, false, now))))
                .containsExactly(new Shortage(new Sku("SKU-B"), 3, 2), new Shortage(new Sku("SKU-C"), 1, 0));
    }

    @Test
    void aProductMarkedAsSoldOutHasNothingToSell() {
        StockLevel marked = new StockLevel(new Sku("SKU-A"), 12, 2, true, Instant.now());

        assertThat(marked.available()).isEqualTo(10);
        assertThat(marked.sellable()).isZero();
        assertThat(marked.unitsLeft()).hasValue(0);
        assertThat(StockLines.of(List.of(line("SKU-A", 1))).shortagesIn(List.of(marked)))
                .containsExactly(new Shortage(new Sku("SKU-A"), 1, 0));
        assertThat(new StockLevel(new Sku("SKU-A"), 7, 2, false, Instant.now()).unitsLeft()).hasValue(5);
        assertThat(new StockLevel(new Sku("SKU-A"), 8, 2, false, Instant.now()).unitsLeft()).isEmpty();
    }

    @Test
    void theStockCannotBeInconsistent() {
        Instant now = Instant.now();
        assertThat(new StockLevel(new Sku("SKU-A"), 5, 5, false, now).available()).isZero();
        assertThatThrownBy(() -> new StockLevel(new Sku("SKU-A"), 5, 6, false, now)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new StockLevel(new Sku("SKU-A"), 5, -1, false, now)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void theOwnerSetsFromZeroTo9999() {
        assertThat(new AvailableUnits(0).value()).isZero();
        assertThat(new AvailableUnits(9_999).value()).isEqualTo(9_999);
        assertThatThrownBy(() -> new AvailableUnits(-1)).isInstanceOf(InvalidStockRequestException.class);
        assertThatThrownBy(() -> new AvailableUnits(10_000)).isInstanceOf(InvalidStockRequestException.class);
    }
}
