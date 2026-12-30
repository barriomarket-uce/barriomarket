package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import ec.barriomarket.inventory.ports.out.ServerClock;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.inventory.ports.out.StockRepository;

import java.util.Optional;

public final class ReleaseStockService implements ReleaseStockUseCase {

    private final ReservationRepository reservations;
    private final ServerClock clock;
    private final ReservationSettlement settlement;

    public ReleaseStockService(ReservationRepository reservations, StockRepository stock,
                               StockEventPublisher publisher, ServerClock clock) {
        this.reservations = reservations;
        this.clock = clock;
        this.settlement = new ReservationSettlement(reservations, stock, publisher);
    }

    @Override
    public Outcome release(OrderId orderId) {
        Optional<Reservation> found = reservations.lock(orderId);
        if (found.isEmpty()) {
            if (reservations.insertIfAbsent(Reservation.releasedBeforeReserving(orderId, clock.now()))) {
                return Outcome.NOT_RESERVED;
            }
            // Its reservation was stored between the two steps: it is the one to release
            found = reservations.lock(orderId);
        }
        Reservation reservation = found.orElseThrow(() -> new IllegalStateException(
                "The reservation of the order " + orderId + " is not there"));
        if (reservation.content().isEmpty()) {
            return Outcome.NOT_RESERVED;
        }
        reservation.release(clock.now()).ifPresent(movement -> settlement.settle(reservation, movement));
        return switch (reservation.status()) {
            case RELEASED -> Outcome.RELEASED;
            case EXPIRED -> Outcome.EXPIRED;
            case RESERVED, CONFIRMED -> throw new IllegalStateException("The order " + orderId + " was not released");
        };
    }
}
