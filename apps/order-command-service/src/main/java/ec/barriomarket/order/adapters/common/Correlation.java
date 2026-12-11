package ec.barriomarket.order.adapters.common;

import ec.barriomarket.shared.outbox.OutboxRelay;
import ec.barriomarket.shared.web.CorrelationIdFilter;

/**
 * Names shared by the adapters that propagate the trace of a request and of an order
 * (HTTP -> MDC -> outbox -> Kafka headers). The request-level names come from the shared libraries.
 */
public final class Correlation {

    public static final String HEADER = CorrelationIdFilter.HEADER;

    /** MDC key of the correlation id: one request and every event it causes. */
    public static final String MDC_KEY = CorrelationIdFilter.MDC_KEY;
    /** MDC key of the order id (and name of the aggregate in the outbox): the whole life cycle of the order. */
    public static final String MDC_ORDER_ID = "orderId";
    /** MDC key of the tenant. */
    public static final String MDC_TENANT_ID = OutboxRelay.TENANT_ID;
    /** MDC key of the event being relayed. */
    public static final String MDC_EVENT_ID = OutboxRelay.EVENT_ID;

    private Correlation() {
    }
}
