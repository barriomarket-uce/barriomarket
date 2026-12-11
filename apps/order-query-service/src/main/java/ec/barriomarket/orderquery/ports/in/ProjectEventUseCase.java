package ec.barriomarket.orderquery.ports.in;

/** Applies an order or fleet event to the read model; idempotent and order-insensitive. */
public interface ProjectEventUseCase {

    ProjectionOutcome project(ProjectionCommand command);
}
