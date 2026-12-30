package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.event.StockReleased;
import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLine;
import ec.barriomarket.inventory.domain.model.StockLines;
import ec.barriomarket.inventory.domain.model.StockMovement;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase.Outcome;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.inventory.ports.out.StockRepository;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isA;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** An unknown order. The same race against PostgreSQL is in ReleaseRaceIT. */
class ReleaseStockServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-30T12:00:00Z");
    private static final OrderId ORDER = new OrderId(UUID.randomUUID());
    private static final Reservation.Content CONTENT = new Reservation.Content(new TenantId(UUID.randomUUID()),
            StockLines.of(List.of(new StockLine(new Sku("SKU-A"), 2))));

    private final ReservationRepository reservations = mock(ReservationRepository.class);
    private final StockRepository stock = mock(StockRepository.class);
    private final StockEventPublisher publisher = mock(StockEventPublisher.class);
    private final ReleaseStockService service = new ReleaseStockService(reservations, stock, publisher, () -> NOW);

    @Test
    void isRecordedWithoutMovingStock() {
        when(reservations.lock(ORDER)).thenReturn(Optional.empty());
        when(reservations.insertIfAbsent(any())).thenReturn(true);

        assertThat(service.release(ORDER)).isEqualTo(Outcome.NOT_RESERVED);
        verifyNoInteractions(stock, publisher);
    }

    @Test
    void whoseReservationArrivesInBetweenIsReadAgainAndReleased() {
        when(reservations.lock(ORDER)).thenReturn(Optional.empty(),
                Optional.of(Reservation.open(ORDER, CONTENT, NOW, Duration.ofMinutes(15))));
        when(reservations.insertIfAbsent(any())).thenReturn(false);

        assertThat(service.release(ORDER)).isEqualTo(Outcome.RELEASED);
        var order = inOrder(stock, reservations, publisher);
        order.verify(stock).lock(CONTENT);
        order.verify(stock).apply(CONTENT, StockMovement.GIVE_BACK);
        order.verify(reservations).updateStatus(any());
        order.verify(publisher).publish(isA(StockReleased.class));
    }
}
