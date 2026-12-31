package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.contracts.catalog.v1.GetStoreProductsResponse;
import ec.barriomarket.contracts.catalog.v1.Store;
import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.exception.CatalogUnavailableException;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.StoreOffer;
import io.grpc.Status;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.slf4j.MDC;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.stream.Stream;

import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.closedStore;
import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.openStore;
import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.product;
import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.response;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * The answers and the codes of the catalog against a real server. The deadlines, the retry and the connections are the
 * ones of {@link UnaryCaller}, which GrpcTripCancellerTest covers.
 */
@Timeout(60)
class GrpcStoreCatalogTest {

    private static final String TENANT = "tenant-1";
    private static final Duration LIMIT = Duration.ofSeconds(60);

    private final FakeCatalogServer server = new FakeCatalogServer();
    private GrpcStoreCatalog catalog;

    @BeforeEach
    void setUp() {
        server.start();
        catalog = new GrpcStoreCatalog(FleetGrpcConfiguration.channel(server.target()), Duration.ofSeconds(30));
    }

    @AfterEach
    void tearDown() {
        MDC.clear();
        catalog.close();
        server.stop();
    }

    @Test
    void translatesTheStoreAndItsProducts() {
        MDC.put(Correlation.MDC_KEY, "corr-1");
        server.answer(TENANT, request -> response(request, openStore(TENANT)).toBuilder()
                .addProducts(product("SKU-3", "Pan de yuca", "0.90", false)).build());

        StoreOffer offer = catalog.offerOf(TENANT, List.of("SKU-1", "SKU-3", "SKU-9"), LIMIT).orElseThrow();

        assertThat(offer.location()).isEqualTo(OrderFixtures.PICKUP);
        assertThat(offer.deliveryFee()).isEqualTo(Money.of("1.50"));
        assertThat(offer.open()).isTrue();
        assertThat(offer.opensAt()).isNull();
        assertThat(offer.products()).containsOnlyKeys("SKU-1", "SKU-3")
                .containsEntry("SKU-1", new StoreOffer.Product("Seco de pollo", Money.of("4.50"), true))
                .containsEntry("SKU-3", new StoreOffer.Product("Pan de yuca", Money.of("0.90"), false));
        assertThat(server.calls(TENANT)).containsExactly(
                new FakeCatalogServer.Call(TENANT, List.of("SKU-1", "SKU-3", "SKU-9"), "corr-1", true));
    }

    @Test
    void aClosedStoreMayHaveANextOpening() {
        Instant opensAt = Instant.parse("2026-12-31T12:00:00Z");
        server.answer(TENANT, request -> response(request, closedStore(TENANT, opensAt)));
        assertThat(catalog.offerOf(TENANT, List.of("SKU-1"), LIMIT)).get()
                .returns(false, StoreOffer::open).returns(opensAt, StoreOffer::opensAt);

        server.answer(TENANT, request -> response(request, closedStore(TENANT, null)));
        assertThat(catalog.offerOf(TENANT, List.of("SKU-1"), LIMIT)).get().returns(null, StoreOffer::opensAt);
    }

    @ParameterizedTest
    @EnumSource(value = Status.Code.class, mode = EnumSource.Mode.EXCLUDE, names = {"OK", "CANCELLED"})
    void onlyNotFoundMeansThatThereIsNoStore(Status.Code code) {
        server.answer(TENANT, request -> {
            throw code.toStatus().asRuntimeException();
        });

        if (code == Status.Code.NOT_FOUND) {
            assertThat(catalog.offerOf(TENANT, List.of("SKU-1"), LIMIT)).isEmpty();
        } else {
            assertThatThrownBy(() -> catalog.offerOf(TENANT, List.of("SKU-1"), LIMIT))
                    .isInstanceOf(CatalogUnavailableException.class);
        }
        boolean repeated = code == Status.Code.UNAVAILABLE || code == Status.Code.DEADLINE_EXCEEDED;
        assertThat(server.calls(TENANT)).hasSize(repeated ? 2 : 1);
    }

    static Stream<Arguments> invalidAnswers() {
        Store store = openStore(TENANT);
        return Stream.of(
                Arguments.of("no store", GetStoreProductsResponse.newBuilder().build()),
                Arguments.of("no location", answer(store.toBuilder().clearLocation().build(), "4.50", "Seco")),
                Arguments.of("no delivery fee", answer(store.toBuilder().clearDeliveryFee().build(), "4.50", "Seco")),
                Arguments.of("negative fee", answer(store.toBuilder().setDeliveryFee("-1.00").build(), "4.50", "Seco")),
                Arguments.of("no price", answer(store, "", "Seco")),
                Arguments.of("negative price", answer(store, "-0.01", "Seco")),
                Arguments.of("no name", answer(store, "4.50", "")));
    }

    private static GetStoreProductsResponse answer(Store store, String price, String name) {
        return GetStoreProductsResponse.newBuilder().setStore(store)
                .addProducts(product("SKU-1", name, price, true)).build();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidAnswers")
    void anAnswerWithoutAPriceOrAPlaceIsNoAnswer(String what, GetStoreProductsResponse answer) {
        server.answer(TENANT, request -> answer);
        assertThatThrownBy(() -> catalog.offerOf(TENANT, List.of("SKU-1"), LIMIT))
                .isInstanceOf(CatalogUnavailableException.class);
    }
}
