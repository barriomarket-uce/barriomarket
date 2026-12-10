package ec.barriomarket.order.adapters.out.messaging;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;

/** Topic routing of the order events (topics created by infra/k8s/academy/kafka.yaml). */
public final class OutboxTopics {

    public static final String ORDER_READY = "order-ready-topic";
    public static final String ORDER_EVENTS = "order-events";

    private OutboxTopics() {
    }

    public static String topicFor(DomainEvent event) {
        return event instanceof OrderReadyForPickup ? ORDER_READY : ORDER_EVENTS;
    }
}
