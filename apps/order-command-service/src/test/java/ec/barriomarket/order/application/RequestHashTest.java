package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.model.DeliveryAddress;
import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class RequestHashTest {

    private static final String TENANT = "0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90";
    private static final GeoPoint HOME = new GeoPoint(-0.1807, -78.4678);
    private static final RequestedLine BREAD = new RequestedLine("PAN", 2);
    private static final RequestedLine CAKE = new RequestedLine("TORTA", 1);

    private static String hash(String tenant, List<RequestedLine> lines, String street, String reference, GeoPoint to) {
        return RequestHash.of(new CreateOrderCommand(tenant, "customer-1", UUID.randomUUID(), lines,
                new DeliveryAddress(street, reference, to)));
    }

    private static String hash(String street, String reference) {
        return hash(TENANT, List.of(BREAD), street, reference, HOME);
    }

    @Test
    void isASha256InHexadecimal() {
        assertThat(hash("Av. Amazonas", null)).matches("[0-9a-f]{64}");
    }

    @Test
    void theSameRequestHasTheSameHashWhateverItsKeyItsCaseOrTheOrderOfItsLines() {
        assertThat(hash(TENANT.toUpperCase(java.util.Locale.ROOT), List.of(CAKE, BREAD), "Calle A", "Azul", HOME))
                .isEqualTo(hash(TENANT, List.of(BREAD, CAKE), "Calle A", "Azul", HOME));
        assertThat(hash(TENANT, List.of(BREAD), "Calle A", null, new GeoPoint(-0.0, 1e-5)))
                .isEqualTo(hash(TENANT, List.of(BREAD), "Calle A", null, new GeoPoint(0, 0.00001)));
    }

    /** Without the lengths, each group would give the same text. */
    @Test
    void differentRequestsNeverGiveTheSameTextWhenTheirFieldsAreJoined() {
        List<String> hashes = List.of(
                hash("Calle A", "12"), hash("Calle A1", "2"), hash("Calle A12", null),
                hash("Calle A;2:12", null), hash("Calle A", ";2:12"), hash("Calle A;2:12;", "-"),
                hash("Calle A", "-"), hash("Calle A-", null));
        assertThat(hashes).doesNotHaveDuplicates();

        assertThat(hash(TENANT, List.of(new RequestedLine("PAN1", 2)), "Calle A", null, HOME))
                .isNotEqualTo(hash(TENANT, List.of(new RequestedLine("PAN", 12)), "Calle A", null, HOME));
    }

    @Test
    void everyFieldCounts() {
        String base = hash(TENANT, List.of(BREAD), "Calle A", "Azul", HOME);
        assertThat(List.of(
                hash("15af634e-0c92-4945-ae39-30f197739a34", List.of(BREAD), "Calle A", "Azul", HOME),
                hash(TENANT, List.of(new RequestedLine("PAN", 3)), "Calle A", "Azul", HOME),
                hash(TENANT, List.of(BREAD, CAKE), "Calle A", "Azul", HOME),
                hash(TENANT, List.of(BREAD), "Calle B", "Azul", HOME),
                hash(TENANT, List.of(BREAD), "Calle A", "Rojo", HOME),
                hash(TENANT, List.of(BREAD), "Calle A", "Azul", new GeoPoint(-0.18070001, -78.4678)),
                hash(TENANT, List.of(BREAD), "Calle A", "Azul", new GeoPoint(-0.1807, -78.46780001))))
                .doesNotContain(base).doesNotHaveDuplicates();
    }
}
