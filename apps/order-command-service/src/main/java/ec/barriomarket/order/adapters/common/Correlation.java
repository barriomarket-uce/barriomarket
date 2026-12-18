package ec.barriomarket.order.adapters.common;

/** Names shared by the adapters that propagate the correlation id (HTTP -> MDC -> Kafka headers). */
public final class Correlation {

    public static final String HEADER = "X-Correlation-Id";
    public static final String MDC_KEY = "correlationId";

    private Correlation() {
    }
}
