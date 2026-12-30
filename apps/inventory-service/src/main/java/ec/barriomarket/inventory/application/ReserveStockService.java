package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.Shortage;
import ec.barriomarket.inventory.domain.model.StockMovement;
import ec.barriomarket.inventory.ports.in.ReserveStockResult;
import ec.barriomarket.inventory.ports.in.ReserveStockResult.Outcome;
import ec.barriomarket.inventory.ports.in.ReserveStockUseCase;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import ec.barriomarket.inventory.ports.out.ServerClock;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.inventory.ports.out.StockRepository;

import java.time.Duration;
import java.util.List;

public final class ReserveStockService implements ReserveStockUseCase {

    private final ReservationRepository reservations;
    private final StockRepository stock;
    private final StockEventPublisher publisher;
    private final ServerClock clock;
    private final Duration timeToLive;
    private final ReservationSettlement settlement;

    public ReserveStockService(ReservationRepository reservations, StockRepository stock,
                               StockEventPublisher publisher, ServerClock clock, Duration timeToLive) {
        this.reservations = reservations;
        this.stock = stock;
        this.publisher = publisher;
        this.clock = clock;
        this.timeToLive = timeToLive;
        this.settlement = new ReservationSettlement(reservations, stock, publisher);
    }

    @Override
    public ReserveStockResult reserve(OrderId orderId, Reservation.Content content) {
        Reservation reservation = Reservation.open(orderId, content, clock.now(), timeToLive);
        // Storing it first makes a repeated call wait here, before it looks at the stock
        if (!reservations.insertIfAbsent(reservation)) {
            return reserveAgain(orderId, content);
        }
        List<Shortage> shortages = content.lines().shortagesIn(stock.lock(content));
        if (!shortages.isEmpty()) {
            return ReserveStockResult.insufficient(shortages);
        }
        stock.apply(content, StockMovement.SET_ASIDE);
        publisher.publish(reservation.event());
        return ReserveStockResult.of(Outcome.RESERVED, reservation.expiresAt());
    }

    private ReserveStockResult reserveAgain(OrderId orderId, Reservation.Content content) {
        Reservation reservation = reservations.lock(orderId).orElseThrow(() -> new IllegalStateException(
                "The reservation of the order " + orderId + " is not there"));
        reservation.reserveAgain(content, clock.now()).ifPresent(movement -> settlement.settle(reservation, movement));
        return switch (reservation.status()) {
            case RESERVED -> ReserveStockResult.of(Outcome.RESERVED, reservation.expiresAt());
            case CONFIRMED -> ReserveStockResult.of(Outcome.ALREADY_CONFIRMED, reservation.expiresAt());
            case RELEASED -> ReserveStockResult.of(Outcome.RELEASED);
            case EXPIRED -> ReserveStockResult.of(Outcome.EXPIRED);
        };
    }
}
