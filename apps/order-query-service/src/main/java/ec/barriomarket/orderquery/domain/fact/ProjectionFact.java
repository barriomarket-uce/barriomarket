package ec.barriomarket.orderquery.domain.fact;

import java.time.Instant;

/** A domain event of another context, reduced to what the read model needs. */
public sealed interface ProjectionFact permits OrderFact, TripFact {

    /** When the change happened on its own side (occurredAt of the event). */
    Instant occurredAt();
}
