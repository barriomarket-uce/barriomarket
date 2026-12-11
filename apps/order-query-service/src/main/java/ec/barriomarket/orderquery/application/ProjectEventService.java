package ec.barriomarket.orderquery.application;

import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.ports.in.ProjectEventUseCase;
import ec.barriomarket.orderquery.ports.in.ProjectionCommand;
import ec.barriomarket.orderquery.ports.in.ProjectionOutcome;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;

import java.time.Clock;
import java.time.Instant;

/**
 * Locks (or creates) the order's row, applies the event with the rules of {@link OrderView} and
 * writes the row only if it changed. Must run in one transaction (TransactionalProjectEventUseCase).
 */
public final class ProjectEventService implements ProjectEventUseCase {

    private final OrderViewStore store;
    private final Clock clock;

    public ProjectEventService(OrderViewStore store, Clock clock) {
        this.store = store;
        this.clock = clock;
    }

    @Override
    public ProjectionOutcome project(ProjectionCommand command) {
        Instant now = clock.instant();
        OrderView view = store.lockOrCreate(command.orderId(), command.tenantId(), now);
        if (!view.apply(command.fact(), now)) {
            return ProjectionOutcome.IGNORED;
        }
        store.save(view);
        return ProjectionOutcome.APPLIED;
    }
}
