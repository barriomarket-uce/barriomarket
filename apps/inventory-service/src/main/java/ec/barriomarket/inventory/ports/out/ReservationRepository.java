package ec.barriomarket.inventory.ports.out;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;

import java.util.Optional;

/** The reservations. A stored one is never deleted: it is what refuses a reservation that arrives late. */
public interface ReservationRepository {

    /**
     * Stores a reservation unless the order already has one. It waits for a transaction that is storing one for the
     * same order: after false, that one can be read with {@link #lock}.
     */
    boolean insertIfAbsent(Reservation reservation);

    /** Reads a reservation and keeps everybody else from changing it until the transaction ends. */
    Optional<Reservation> lock(OrderId orderId);

    /** Like {@link #lock}, for the oldest reservation that is past its time and that nobody else has locked. */
    Optional<Reservation> lockNextExpired();

    void updateStatus(Reservation reservation);
}
