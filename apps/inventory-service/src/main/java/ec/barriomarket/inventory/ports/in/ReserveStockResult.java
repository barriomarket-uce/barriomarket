package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.Shortage;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * @param expiresAt with RESERVED and ALREADY_CONFIRMED
 * @param shortages with INSUFFICIENT_STOCK
 */
public record ReserveStockResult(Outcome outcome, Optional<Instant> expiresAt, List<Shortage> shortages) {

    public enum Outcome {
        RESERVED,
        INSUFFICIENT_STOCK,
        ALREADY_CONFIRMED,
        RELEASED,
        EXPIRED
    }

    public static ReserveStockResult of(Outcome outcome) {
        return new ReserveStockResult(outcome, Optional.empty(), List.of());
    }

    public static ReserveStockResult of(Outcome outcome, Optional<Instant> expiresAt) {
        return new ReserveStockResult(outcome, expiresAt, List.of());
    }

    public static ReserveStockResult insufficient(List<Shortage> shortages) {
        return new ReserveStockResult(Outcome.INSUFFICIENT_STOCK, Optional.empty(), List.copyOf(shortages));
    }
}
