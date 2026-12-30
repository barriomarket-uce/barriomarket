package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import ec.barriomarket.inventory.ports.out.ServerClock;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.inventory.ports.out.StockRepository;

import java.util.Optional;

public final class ExpireReservationService implements ExpireReservationUseCase {

    private final ReservationRepository reservations;
    private final ServerClock clock;
    private final ReservationSettlement settlement;

    public ExpireReservationService(ReservationRepository reservations, StockRepository stock,
                                    StockEventPublisher publisher, ServerClock clock) {
        this.reservations = reservations;
        this.clock = clock;
        this.settlement = new ReservationSettlement(reservations, stock, publisher);
    }

    @Override
    public boolean expireNext() {
        Optional<Reservation> found = reservations.lockNextExpired();
        found.ifPresent(reservation -> reservation.expire(clock.now())
                .ifPresent(movement -> settlement.settle(reservation, movement)));
        return found.isPresent();
    }
}
