package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.domain.model.StockConfirmation;
import ec.barriomarket.order.domain.model.StockReservation;
import ec.barriomarket.order.ports.out.StockReservations;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;

/** An inventory with units for everybody, unless a test says otherwise. Every call checks that no transaction is open. */
final class RecordingStock implements StockReservations {

    static final Instant ENDS = OrderFixtures.NOW.plusSeconds(777);
    static final Supplier<StockReservation> RESERVED = () -> new StockReservation.Reserved(ENDS);

    private final RecordingUnitOfWork unitOfWork;
    /** The units that are set aside now, by order. */
    final Map<OrderId, List<RequestedLine>> setAside = new HashMap<>();
    final List<OrderId> asked = new ArrayList<>();
    final List<OrderId> released = new ArrayList<>();
    Supplier<StockReservation> answer = RESERVED;
    Duration limit;
    final List<OrderId> confirmed = new ArrayList<>();
    Supplier<StockConfirmation> confirmation = () -> StockConfirmation.CONFIRMED;

    RecordingStock(RecordingUnitOfWork unitOfWork) {
        this.unitOfWork = unitOfWork;
    }

    private void outsideOfATransaction() {
        assertThat(unitOfWork.open).as("the inventory is asked outside of any transaction").isFalse();
    }

    @Override
    public StockReservation reserve(OrderId orderId, String tenantId, List<RequestedLine> lines, Duration limit) {
        outsideOfATransaction();
        this.limit = limit;
        asked.add(orderId);
        StockReservation result = answer.get();
        if (result instanceof StockReservation.Reserved) {
            setAside.put(orderId, lines);
        }
        return result;
    }

    @Override
    public StockConfirmation confirm(OrderId orderId) {
        outsideOfATransaction();
        confirmed.add(orderId);
        return confirmation.get();
    }

    @Override
    public void releaseLater(OrderId orderId) {
        outsideOfATransaction();
        released.add(orderId);
        setAside.remove(orderId);
    }
}
