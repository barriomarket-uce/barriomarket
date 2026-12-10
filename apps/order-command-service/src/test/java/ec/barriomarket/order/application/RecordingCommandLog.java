package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.out.OrderCommandApplied;
import ec.barriomarket.order.ports.out.OrderCommandLog;

import java.util.ArrayList;
import java.util.List;

final class RecordingCommandLog implements OrderCommandLog {

    final List<OrderCommandApplied> applied = new ArrayList<>();

    @Override
    public void commandApplied(OrderCommandApplied command) {
        applied.add(command);
    }
}
