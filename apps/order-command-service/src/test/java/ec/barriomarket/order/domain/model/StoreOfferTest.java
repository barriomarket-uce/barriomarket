package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.ProductsUnavailableException;
import ec.barriomarket.order.domain.exception.StoreClosedException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class StoreOfferTest {

    private static final Instant OPENS_AT = Instant.parse("2026-12-31T12:00:00Z");
    private static final Map<String, StoreOffer.Product> PRODUCTS = Map.of(
            "PAN", new StoreOffer.Product("Pan de yuca", Money.of("0.90"), true),
            "TORTA", new StoreOffer.Product("Torta", Money.of("12.00"), false));

    private static StoreOffer store(boolean open, Instant opensAt) {
        return new StoreOffer(OrderFixtures.PICKUP, Money.of("1.50"), open, opensAt, PRODUCTS);
    }

    private static List<OrderLine> price(StoreOffer offer, String... skus) {
        return offer.price("tenant-1", java.util.Arrays.stream(skus).map(sku -> new RequestedLine(sku, 3)).toList());
    }

    @Test
    void theLinesHaveTheNameAndThePriceOfTheCatalog() {
        assertThat(price(store(true, null), "PAN"))
                .containsExactly(new OrderLine("PAN", "Pan de yuca", Money.of("0.90"), 3));
    }

    @Test
    void tellsTheUnknownProductsFromTheSoldOutOnes() {
        assertThatThrownBy(() -> price(store(true, null), "PAN", "NADA", "TORTA"))
                .isInstanceOfSatisfying(ProductsUnavailableException.class, e -> {
                    assertThat(e.unknown()).containsExactly("NADA");
                    assertThat(e.soldOut()).containsExactly("TORTA");
                });
    }

    @Test
    void aClosedStoreSellsNothingWhateverTheProducts() {
        assertThatThrownBy(() -> price(store(false, OPENS_AT), "NADA"))
                .isInstanceOfSatisfying(StoreClosedException.class, e -> assertThat(e.opensAt()).contains(OPENS_AT));
        assertThatThrownBy(() -> price(store(false, null), "PAN"))
                .isInstanceOfSatisfying(StoreClosedException.class, e -> assertThat(e.opensAt()).isEmpty());
    }

    @ParameterizedTest
    @ValueSource(ints = {-1, 0, 21})
    void aLineHasFrom1To20Units(int quantity) {
        assertThatThrownBy(() -> new RequestedLine("PAN", quantity)).isInstanceOf(InvalidOrderException.class);
        assertThat(new RequestedLine("PAN", 1).quantity()).isEqualTo(1);
        assertThat(new RequestedLine("PAN", 20).quantity()).isEqualTo(20);
    }
}
