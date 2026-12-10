package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.ports.out.DomainEventPublisher;

import java.util.ArrayList;
import java.util.List;

final class RecordingEventPublisher implements DomainEventPublisher {

    final List<DomainEvent> events = new ArrayList<>();

    @Override
    public void publish(DomainEvent event) {
        events.add(event);
    }
}
