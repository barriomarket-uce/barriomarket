package ec.barriomarket.orderquery.ports.in;

import ec.barriomarket.orderquery.domain.fact.ProjectionFact;

import java.util.Objects;

/** One event of the order or of its trip, addressed to the order's row. */
public record ProjectionCommand(String orderId, String tenantId, ProjectionFact fact) {

    public ProjectionCommand {
        Objects.requireNonNull(orderId, "orderId");
        Objects.requireNonNull(tenantId, "tenantId");
        Objects.requireNonNull(fact, "fact");
    }
}
