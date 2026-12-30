package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.ports.in.ConfirmStockUseCase;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import ec.barriomarket.inventory.ports.out.ServerClock;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.inventory.ports.out.StockRepository;

import java.util.Optional;

public final class ConfirmStockService implements ConfirmStockUseCase {

    private final ReservationRepository reservations;
    private final ServerClock clock;
    private final ReservationSettlement settlement;

    public ConfirmStockService(ReservationRepository reservations, StockRepository stock,
                               StockEventPublisher publisher, ServerClock clock) {
        this.reservations = reservations;
        this.clock = clock;
        this.settlement = new ReservationSettlement(reservations, stock, publisher);
    }

    @Override
    public Outcome confirm(OrderId orderId) {
        Optional<Reservation> found = reservations.lock(orderId);
        if (found.isEmpty()) {
            return Outcome.NOT_FOUND;
        }
        Reservation reservation = found.get();
        reservation.confirm(clock.now()).ifPresent(movement -> settlement.settle(reservation, movement));
        return switch (reservation.status()) {
            case CONFIRMED -> Outcome.CONFIRMED;
            case RELEASED -> Outcome.RELEASED;
            case EXPIRED -> Outcome.EXPIRED;
            case RESERVED -> throw new IllegalStateException("The order " + orderId + " was not confirmed");
        };
    }
}
