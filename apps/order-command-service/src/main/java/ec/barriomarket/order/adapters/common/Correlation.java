package ec.barriomarket.order.adapters.common;

/**
 * Names shared by the adapters that propagate the trace of a request and of an order
 * (HTTP -> MDC -> outbox -> Kafka headers).
 */
public final class Correlation {

    public static final String HEADER = "X-Correlation-Id";

    /** MDC key of the correlation id: one request and every event it causes. */
    public static final String MDC_KEY = "correlationId";
    /** MDC key of the order id: the whole life cycle of the order. */
    public static final String MDC_ORDER_ID = "orderId";
    /** MDC key of the tenant. */
    public static final String MDC_TENANT_ID = "tenantId";
    /** MDC key of the event being relayed. */
    public static final String MDC_EVENT_ID = "eventId";

    private Correlation() {
    }
}
