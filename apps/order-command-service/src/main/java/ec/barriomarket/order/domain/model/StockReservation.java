package ec.barriomarket.order.domain.model;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

/** What the inventory says when an order asks for its units: all of them or none. */
public sealed interface StockReservation {

    /** The units are set aside for the order until this moment. */
    record Reserved(Instant expiresAt) implements StockReservation {
        public Reserved {
            Objects.requireNonNull(expiresAt, "expiresAt");
        }
    }

    /** Nothing was set aside. */
    record Insufficient(List<StockShortage> shortages) implements StockReservation {
        public Insufficient {
            shortages = List.copyOf(shortages);
        }
    }
}
