package ec.barriomarket.order.adapters.in.rest;

/** Caller identity of a request: tenant (merchant) and, when present, the customer. */
public record RequestContext(String tenantId, String customerId) {
}
