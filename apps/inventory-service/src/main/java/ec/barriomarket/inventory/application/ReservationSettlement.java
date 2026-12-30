package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.StockMovement;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.inventory.ports.out.StockRepository;

/** Stores a change of a locked reservation: its stock, its status and its event. */
final class ReservationSettlement {

    private final ReservationRepository reservations;
    private final StockRepository stock;
    private final StockEventPublisher publisher;

    ReservationSettlement(ReservationRepository reservations, StockRepository stock, StockEventPublisher publisher) {
        this.reservations = reservations;
        this.stock = stock;
        this.publisher = publisher;
    }

    void settle(Reservation reservation, StockMovement movement) {
        Reservation.Content content = reservation.content().orElseThrow();
        stock.lock(content);
        stock.apply(content, movement);
        reservations.updateStatus(reservation);
        publisher.publish(reservation.event());
    }
}
