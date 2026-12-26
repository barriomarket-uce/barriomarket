package ec.barriomarket.order.ports.in;

/** Moves an order as its trip advances: ASSIGNED, IN_TRANSIT and DELIVERED. */
public interface RecordTripProgressUseCase {

    /**
     * Reports that do not apply (repeated, late, of a cancelled or unknown order) are a result and
     * never an exception, because no retry can change them. An exception means that a retry may
     * succeed: the database is not available or the order changed at the same time.
     */
    TripProgressResult record(RecordTripProgressCommand command);
}
