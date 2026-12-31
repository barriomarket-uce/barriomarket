package ec.barriomarket.order.application;

import java.time.Duration;

/**
 * When each step of a new order has to be over, counted from the start of the request. A step that was quick leaves its
 * time to the next one. Storing the order, the last step, has the limits of the database.
 */
public record CreationTimes(Duration catalogBy, Duration reservationBy) {

    public CreationTimes {
        if (catalogBy.isNegative() || reservationBy.compareTo(catalogBy) <= 0) {
            throw new IllegalArgumentException("The catalog goes before the reservation");
        }
    }

    /** What is left until a mark, maybe nothing. */
    static Duration left(long startNanos, Duration mark) {
        Duration left = mark.minusNanos(System.nanoTime() - startNanos);
        return left.isNegative() ? Duration.ZERO : left;
    }
}
