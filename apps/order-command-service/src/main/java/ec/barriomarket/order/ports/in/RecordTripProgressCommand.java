package ec.barriomarket.order.ports.in;

/** orderId is the raw value of the event: an invalid one is a result, not an error. */
public record RecordTripProgressCommand(String orderId, String tenantId, TripProgress progress) {
}
